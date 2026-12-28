/**
 * A small in-memory stand-in for the Prisma client, for the clinic tests.
 *
 * It evaluates the queries it is given (where, select, nested relations,
 * counts, conditional updates), so a test fails when a query asks for the
 * wrong rows, not only when a function is not called. It covers the query
 * shapes the clinic module uses and throws on one it does not know.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

type Relation = { model: string; kind: "one" | "many"; key: string };

const RELATIONS: Record<string, Record<string, Relation>> = {
  clinicAccount: {
    store: { model: "store", kind: "one", key: "storeId" },
    sites: { model: "clinicSite", kind: "many", key: "clinicAccountId" },
    supplyLists: { model: "supplyList", kind: "many", key: "clinicAccountId" },
  },
  clinicSite: { account: { model: "clinicAccount", kind: "one", key: "clinicAccountId" } },
  clinicAccountMember: { user: { model: "user", kind: "one", key: "userId" } },
  supplyList: {
    site: { model: "clinicSite", kind: "one", key: "siteId" },
    account: { model: "clinicAccount", kind: "one", key: "clinicAccountId" },
    lines: { model: "supplyListLine", kind: "many", key: "supplyListId" },
  },
  supplyListLine: {
    supplyList: { model: "supplyList", kind: "one", key: "supplyListId" },
    variant: { model: "productVariant", kind: "one", key: "variantId" },
  },
  reorderDraft: {
    site: { model: "clinicSite", kind: "one", key: "siteId" },
    account: { model: "clinicAccount", kind: "one", key: "clinicAccountId" },
    supplyList: { model: "supplyList", kind: "one", key: "supplyListId" },
    createdBy: { model: "user", kind: "one", key: "createdById" },
    submittedBy: { model: "user", kind: "one", key: "submittedById" },
    lines: { model: "reorderDraftLine", kind: "many", key: "reorderDraftId" },
  },
  reorderDraftLine: {
    draft: { model: "reorderDraft", kind: "one", key: "reorderDraftId" },
    variant: { model: "productVariant", kind: "one", key: "variantId" },
  },
  productVariant: { product: { model: "product", kind: "one", key: "productId" } },
};

export type TestDb = ReturnType<typeof createTestDb>;

export function createTestDb() {
  const tables: Record<string, Row[]> = {};
  let sequence = 0;
  const table = (model: string): Row[] => (tables[model] ??= []);

  const related = (model: string, field: string, row: Row): Row | Row[] | null => {
    const relation = RELATIONS[model]?.[field];
    if (!relation) throw new Error(`test db: ${model}.${field} is not a known relation`);
    if (relation.kind === "one") {
      return table(relation.model).find((r) => r.id === row[relation.key]) ?? null;
    }
    return table(relation.model).filter((r) => r[relation.key] === row.id);
  };

  const scalarMatches = (value: unknown, condition: unknown): boolean => {
    if (condition === null || typeof condition !== "object" || condition instanceof Date) {
      return value === condition || (value == null && condition == null);
    }
    const ops = condition as Record<string, unknown>;
    return Object.entries(ops).every(([op, operand]) => {
      if (op === "mode") return true;
      if (op === "in") return (operand as unknown[]).includes(value);
      // As in SQL: null is never "not equal" to a value.
      if (op === "not") return value != null && value !== operand;
      if (op === "equals") return value === operand;
      if (op === "contains") {
        const insensitive = ops.mode === "insensitive";
        const hay = insensitive ? String(value ?? "").toLowerCase() : String(value ?? "");
        const needle = insensitive ? String(operand).toLowerCase() : String(operand);
        return value != null && hay.includes(needle);
      }
      throw new Error(`test db: operator ${op} is not supported`);
    });
  };

  const matches = (model: string, row: Row, where: Where | undefined): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([field, condition]) => {
      if (condition === undefined) return true;
      if (field === "OR") return (condition as Where[]).some((w) => matches(model, row, w));
      if (field === "AND") return (condition as Where[]).every((w) => matches(model, row, w));
      if (field === "NOT") return !matches(model, row, condition as Where);
      if (RELATIONS[model]?.[field]) {
        const target = related(model, field, row);
        const relation = RELATIONS[model]![field]!;
        if (Array.isArray(target))
          throw new Error("test db: filters on a list relation are not supported");
        return target != null && matches(relation.model, target, condition as Where);
      }
      return scalarMatches(row[field], condition);
    });
  };

  const project = (model: string, row: Row, select: Record<string, unknown> | undefined): Row => {
    if (!select) return { ...row };
    const out: Row = {};
    for (const [field, spec] of Object.entries(select)) {
      if (!spec) continue;
      if (field === "_count") {
        const counts: Row = {};
        const wanted = (spec as { select: Record<string, boolean> }).select;
        for (const name of Object.keys(wanted)) {
          counts[name] = (related(model, name, row) as Row[]).length;
        }
        out._count = counts;
        continue;
      }
      const relation = RELATIONS[model]?.[field];
      if (!relation) {
        if (spec !== true) throw new Error(`test db: ${model}.${field} is selected as a relation`);
        out[field] = row[field] ?? null;
        continue;
      }
      const inner =
        spec === true ? undefined : (spec as { select?: Record<string, unknown> }).select;
      const target = related(model, field, row);
      out[field] = Array.isArray(target)
        ? target.map((r) => project(relation.model, r, inner))
        : target && project(relation.model, target, inner);
    }
    return out;
  };

  const sorted = (rows: Row[], orderBy: unknown): Row[] => {
    const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<
      string,
      "asc" | "desc"
    >[];
    return [...rows].sort((a, b) => {
      for (const key of keys) {
        const [field, direction] = Object.entries(key)[0]!;
        const left = a[field] as string | number | Date;
        const right = b[field] as string | number | Date;
        if (left === right) continue;
        const order = left < right ? -1 : 1;
        return direction === "desc" ? -order : order;
      }
      return 0;
    });
  };

  const insert = (model: string, data: Row): Row => {
    const row: Row = { id: `${model}-${++sequence}`, createdAt: new Date(), updatedAt: new Date() };
    const nested: [string, Row[]][] = [];
    for (const [field, value] of Object.entries(data)) {
      const relation = RELATIONS[model]?.[field];
      if (relation?.kind === "many") {
        nested.push([field, (value as { create: Row[] }).create]);
      } else {
        row[field] = value;
      }
    }
    table(model).push(row);
    for (const [field, rows] of nested) {
      const relation = RELATIONS[model]![field]!;
      for (const child of rows) insert(relation.model, { ...child, [relation.key]: row.id });
    }
    return row;
  };

  type Args = {
    where?: Where;
    select?: Record<string, unknown>;
    orderBy?: unknown;
    take?: number;
    data?: Row;
    by?: string[];
  };

  const delegate = (model: string) => ({
    findUnique: async (args: Args) => {
      const row = table(model).find((r) => matches(model, r, args.where));
      return row ? project(model, row, args.select) : null;
    },
    findUniqueOrThrow: async (args: Args) => {
      const row = table(model).find((r) => matches(model, r, args.where));
      if (!row) throw new Error(`test db: no ${model} found`);
      return project(model, row, args.select);
    },
    findFirst: async (args: Args) => {
      const row = sorted(table(model), args.orderBy).find((r) => matches(model, r, args.where));
      return row ? project(model, row, args.select) : null;
    },
    findMany: async (args: Args = {}) => {
      const rows = sorted(table(model), args.orderBy).filter((r) => matches(model, r, args.where));
      return rows.slice(0, args.take ?? rows.length).map((r) => project(model, r, args.select));
    },
    count: async (args: Args = {}) =>
      table(model).filter((r) => matches(model, r, args.where)).length,
    create: async (args: Args) => project(model, insert(model, args.data ?? {}), args.select),
    update: async (args: Args) => {
      const row = table(model).find((r) => matches(model, r, args.where));
      if (!row) throw new Error(`test db: no ${model} to update`);
      Object.assign(row, args.data, { updatedAt: new Date() });
      return project(model, row, args.select);
    },
    updateMany: async (args: Args) => {
      const rows = table(model).filter((r) => matches(model, r, args.where));
      for (const row of rows) Object.assign(row, args.data, { updatedAt: new Date() });
      return { count: rows.length };
    },
    delete: async (args: Args) => {
      const index = table(model).findIndex((r) => matches(model, r, args.where));
      if (index < 0) throw new Error(`test db: no ${model} to delete`);
      return table(model).splice(index, 1)[0];
    },
    deleteMany: async (args: Args) => {
      const keep = table(model).filter((r) => !matches(model, r, args.where));
      const count = table(model).length - keep.length;
      tables[model] = keep;
      return { count };
    },
    groupBy: async (args: Args) => {
      const groups = new Map<string, Row>();
      for (const row of table(model).filter((r) => matches(model, r, args.where))) {
        const key = (args.by ?? []).map((field) => String(row[field])).join("|");
        const group =
          groups.get(key) ??
          ({
            ...Object.fromEntries((args.by ?? []).map((field) => [field, row[field]])),
            _count: { _all: 0 },
          } as Row);
        (group._count as { _all: number })._all += 1;
        groups.set(key, group);
      }
      return [...groups.values()];
    },
  });

  const client: Record<string, unknown> = {};
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, name: string) {
      if (name === "$transaction") {
        return async (run: (tx: unknown) => Promise<unknown>) => {
          // All or nothing: a throw inside puts every table back.
          const before = JSON.stringify(tables);
          try {
            return await run(proxy);
          } catch (error) {
            const restored = JSON.parse(before) as Record<string, Row[]>;
            for (const key of Object.keys(tables)) delete tables[key];
            Object.assign(tables, restored);
            throw error;
          }
        };
      }
      return (target[name] ??= delegate(name));
    },
  };
  const proxy = new Proxy(client, handler);

  return {
    prisma: proxy,
    /** Adds a row as given and returns it. */
    add: <T extends Row>(model: string, data: T): T & { id: string } =>
      insert(model, data) as T & { id: string },
    rows: (model: string): Row[] => table(model),
    /** Names of every table a test or the code under test has touched. */
    touched: (): string[] => Object.keys(tables).sort(),
  };
}
