/**
 * Product Studio publish source-level canaries (2026-10-22).
 *
 * The structural guarantees of the second external write-back that cannot be
 * expressed as unit tests: that exactly one module can send content to a
 * store, that the log is written before each request, that no background or
 * bulk path exists, that a page render never loads the write path, and that
 * the price client stays untouched by this feature.
 *
 * The helpers below are deliberate copies of the ones in the pricing canaries.
 * A canary suite that imported its own reading machinery from the code it
 * polices would be weaker for it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..", "..");

const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

function collectSource(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectSource(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const rel = (file: string) => file.slice(ROOT.length + 1).replace(/\\/g, "/");
const allSource = () => collectSource(join(ROOT, "src"));

const SERVICE = "src/server/services/product-studio/publish.ts";
/** The publish path, without the restore that follows it (DAT-01n). */
const publishSection = (code: string) => code.slice(0, code.indexOf("export type RestoreStep"));
/** The restore (DAT-01n): undoes a publish from its before-snapshot. */
const restoreSection = (code: string) =>
  code.slice(
    code.indexOf("export type RestoreStep"),
    code.indexOf("export type TwinPublishResult"),
  );
/** Publishing to a linked listing on another store (2026-12-29). */
const twinSection = (code: string) =>
  code.slice(
    code.indexOf("export type TwinPublishResult"),
    code.indexOf("export { TWIN_BACKLOG_BATCH_SIZES }"),
  );
/** The backlog batch (2026-12-30): a person-pressed loop over publishToTwinListing. */
const backlogSection = (code: string) =>
  code.slice(code.indexOf("export { TWIN_BACKLOG_BATCH_SIZES }"));
const RULES = "src/server/services/product-studio/publish-eligibility.ts";
const READ_ONLY = "src/server/services/product-studio/publish-read.ts";
const CLIENT = "src/server/integrations/bigcommerce/catalog-publish.ts";
// The price client is deliberately not named here: its own canaries keep it
// price-only and police who may mention it.
const ACTIONS = "src/app/(dashboard)/products/studio/publish-actions.ts";
const PANEL = "src/app/(dashboard)/products/studio/[id]/publish-panel.tsx";
const PAGE = "src/app/(dashboard)/products/studio/[id]/page.tsx";

const CLIENT_IMPORT = "integrations/bigcommerce/catalog-publish";
const SERVICE_IMPORT_RE = /["']@?[^"']*services\/product-studio\/publish["']/;

const SELF = "publish-canaries.test.ts";

describe("only one module can send Product Studio content to a store", () => {
  it("creates ProductStudioPublishLog rows only in the publish service", () => {
    const allowed = new Set([SERVICE, "src/server/security/chokepoints.test.ts"]);
    const offenders: string[] = [];
    for (const file of allSource()) {
      if (file.endsWith(SELF)) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (code.includes("productStudioPublishLog.create") && !allowed.has(rel(file))) {
        offenders.push(rel(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("imports the content client only from the publish service and its own test", () => {
    const allowed = new Set([
      SERVICE,
      RULES,
      "src/server/integrations/bigcommerce/catalog-publish.test.ts",
      // Mocks the client so the linked-listing publish runs with no store (2026-12-29).
      "src/server/services/product-studio/twin-publish.test.ts",
    ]);
    const offenders: string[] = [];
    for (const file of allSource()) {
      if (file.endsWith(SELF)) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (code.includes(CLIENT_IMPORT) && !allowed.has(rel(file))) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });

  it("the rules module takes only a constant from the client, never a request function", () => {
    const code = stripComments(read(RULES));
    expect(code).toMatch(
      /import \{ MAX_IMAGE_ALT_LENGTH \} from "@\/server\/integrations\/bigcommerce\/catalog-publish"/,
    );
    expect(code).not.toMatch(/fetch\(|uploadBigCommerce|writeBigCommerce|readBigCommerce/);
  });

  it("the client adds an image and sets a description, and nothing else", () => {
    const code = stripComments(read(CLIENT));
    // Two JSON bodies, each a literal of named fields, never a spread: the
    // description (that one field) and the main-image promotion (thumbnail
    // flag and position only).
    expect(code).toContain("body: { description: args.html }");
    expect(code).toContain("body: { is_thumbnail: args.isThumbnail, sort_order: args.sortOrder }");
    expect(code).not.toMatch(/\.\.\.args|\.\.\.request/);
    expect(code.match(/JSON\.stringify\(/g)?.length).toBe(2);
    expect(code.match(/method:\s*"PUT",/g)?.length).toBe(2);
    // The multipart form carries exactly these four fields: the bytes, the
    // alt text, the order, and the thumbnail flag, which is false unless the
    // request is a replacement for the thumbnail.
    const appended = [...code.matchAll(/form\.append\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect(appended.sort()).toEqual(["description", "image_file", "is_thumbnail", "sort_order"]);
    expect(code).toContain("is_thumbnail: request.isThumbnail === true");
    // Exactly one delete, in the function that removes a replaced image by
    // id, and never a URL the store would have to fetch.
    // Once in the request sent (the fetch init) and once in the log payload
    // builder, which records it; no other delete anywhere in the module.
    expect(code.match(/method:\s*"DELETE",/g)?.length).toBe(1);
    expect(code.match(/method:\s*"DELETE" as const/g)?.length).toBe(1);
    expect(code.match(/method:\s*"DELETE"/g)?.length).toBe(2);
    expect(code).toContain("export async function deleteBigCommerceProductImage(");
    expect(code).not.toContain("image_url");
    expect(code).not.toContain("sale_price");
  });

  it("an edited description can be marked again after publishing; an unchanged one cannot", () => {
    const code = stripComments(read(SERVICE));
    const mark = code.slice(
      code.indexOf("export async function setDescriptionUploadMark"),
      code.indexOf("export type PublishItemResult"),
    );
    expect(mark).toContain("descriptionNeedsPublish({");
    expect(mark).toContain("lastPublishedDescriptionHtml(project.id, project.productId)");
    expect(mark).not.toContain("its mark is part of the record");
  });

  it("the service removes only the image a published draft recorded, and only after its replacement is up", () => {
    const code = publishSection(stripComments(read(SERVICE)));
    // One call, keyed on the id found in the pre-write snapshot that matches
    // the replaced draft's recorded id; never a listing-wide sweep.
    expect(code.match(/deleteBigCommerceProductImage\(\{/g)?.length).toBe(1);
    expect(code).toContain("image.id === item.replacesImageId");
    expect(code).toContain("imageId: replaced.id");
    expect(code.indexOf("uploadBigCommerceProductImage({")).toBeLessThan(
      code.indexOf("deleteBigCommerceProductImage({"),
    );
    // The thumbnail flag is inherited from the replaced image only.
    // ...or from the main-image choice, the only other way a draft takes the flag.
    expect(code).toContain("isThumbnail: item.isMainImage || replaced?.isThumbnail === true");
    // The replaced image's id comes from the rules module, which takes it
    // from a published draft's own record.
    expect(stripComments(read(RULES))).toContain("replacesImageId: liveImageIdForSlot(");
  });
});

describe("the publish service is gated, logged and single-shot", () => {
  it("requires all three flags, re-asserts the Super Admin permission, and audits every outcome", () => {
    const code = stripComments(read(SERVICE));
    expect(code).toContain("flagsBlockingPublish()");
    expect(code).toContain("actorPermissions.includes(PUBLISH_PERMISSION)");
    expect(stripComments(read(RULES))).toContain(
      "PUBLISH_PERMISSION = PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE",
    );
    for (const action of [
      "product_studio.publish_refused",
      "product_studio.publish_requested",
      "product_studio.publish_succeeded",
      "product_studio.publish_failed",
    ]) {
      expect(code, "must audit " + action).toContain(action);
    }
  });

  it("writes each log row before its request goes out", () => {
    const code = stripComments(read(SERVICE));
    const imageLog = code.indexOf("productStudioPublishLog.create");
    const imageCall = code.indexOf("uploadBigCommerceProductImage({");
    expect(imageLog).toBeGreaterThan(-1);
    expect(imageLog).toBeLessThan(imageCall);
    const descriptionLog = code.indexOf("productStudioPublishLog.create", imageCall);
    const descriptionCall = code.indexOf("writeBigCommerceProductDescription({");
    expect(descriptionLog).toBeGreaterThan(-1);
    expect(descriptionLog).toBeLessThan(descriptionCall);
  });

  it("refuses to write without a successful pre-write read", () => {
    const code = stripComments(read(SERVICE));
    expect(code).toContain("readBigCommerceProductContent({");
    expect(code).toContain('reason: "pre_write_read_failed"');
    expect(code.indexOf("readBigCommerceProductContent({")).toBeLessThan(
      code.indexOf("productStudioPublishLog.create"),
    );
  });

  it("takes a 404 on that read as the store's word: the product is retired, the publish refused (2026-11-11)", () => {
    // The main publish; the linked-listing publish has its own check below.
    const code = publishSection(stripComments(read(SERVICE)));
    expect(code).toContain("if (!before.ok && before.status === 404) {");
    expect(code).toContain('noticedBy: "publish_read_404"');
    expect(code).toContain('reason: "listing_removed"');
    // Only the one retirement module touches the product; it runs before any
    // log row could be written, and the generic read failure keeps its own path.
    expect(code.match(/retireProductsRemovedFromStore\(\{/g)?.length).toBe(1);
    expect(code.indexOf("retireProductsRemovedFromStore({")).toBeLessThan(
      code.indexOf("productStudioPublishLog.create"),
    );
    expect(code).not.toMatch(/prisma\.product\.(update|updateMany|delete)/);
    // A retired product is refused by the rules before anything is read, so
    // a gone listing is never read twice; the page shows the same reason.
    const rules = stripComments(read(RULES));
    expect(rules).toContain("if (product.deletedAt) {");
    expect(rules).toContain("export function removedListingReason(");
    for (const file of [
      SERVICE,
      "src/server/services/product-studio/index.ts",
      "src/server/services/product-studio/autopilot.ts",
    ]) {
      expect(stripComments(read(file)), file + " must select the product's deletedAt").toContain(
        "deletedAt: true",
      );
    }
  });

  it("sends each item once, stops at the first failure, and has no scheduler or bulk path", () => {
    const whole = stripComments(read(SERVICE));
    const code = publishSection(whole);
    expect(code).toContain("publishedAt: writtenAt");
    expect(code).toContain("descriptionPublishedAt: writtenAt");
    expect(whole).not.toMatch(
      /inngest|createFunction|cron|setInterval|findMany\(\s*\{\s*where:\s*\{\s*status/,
    );
    // Three `break` statements: one per item kind (image upload, main-image
    // promotion, description), each after a failure.
    expect(code.match(/\bbreak;/g)?.length).toBe(3);
  });

  it("marks the project approved only after a complete, successful publish from needs_review", () => {
    // Product owner, 2026-10-28: once content is on the store the project is
    // approved, whatever drafts were rejected. A failed publish never does it.
    const service = stripComments(read(SERVICE));
    expect(service).toContain(
      'if (failed.length === 0 && sent > 0 && row.status === "needs_review") {',
    );
    expect(service).toContain('action: "product_studio.project_approved_on_publish"');
    expect(service.match(/data: \{ status: "approved" \}/g)?.length).toBe(1);
  });

  it("is unreachable from any background function or the worker entrypoint", () => {
    const offenders: string[] = [];
    for (const file of allSource()) {
      const path = rel(file);
      if (!path.startsWith("src/server/inngest/") && !path.includes("worker")) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (SERVICE_IMPORT_RE.test(code) || code.includes(CLIENT_IMPORT)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  it("is imported by the publish actions and the unattended-run publish module, and nothing else", () => {
    // autopilot-publish.ts (2026-10-27) is the one background caller: once
    // per product at the end of its run, under the run's Approval row, with
    // the creator's permissions re-read from the database. Its own canaries
    // in autopilot-canaries.test.ts hold that shape.
    const allowed = new Set([ACTIONS, "src/server/services/product-studio/autopilot-publish.ts"]);
    const offenders: string[] = [];
    for (const file of allSource()) {
      if (file.endsWith(SELF)) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (SERVICE_IMPORT_RE.test(code) && !allowed.has(rel(file))) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });

  it("is never imported by a page or layout render; the page reads only the read-only module", () => {
    const page = stripComments(read(PAGE));
    expect(page).toContain("product-studio/publish-read");
    expect(page).toContain("product-studio/publish-eligibility");
    expect(page).not.toMatch(SERVICE_IMPORT_RE);
    expect(page).not.toContain(CLIENT_IMPORT);
    expect(page).toContain("canUserPublish(user)");
    const readOnly = stripComments(read(READ_ONLY));
    expect(readOnly).not.toMatch(/integrations\/bigcommerce|fetch\(/);
  });

  it("every publish action requires the Super Admin-only permission at the boundary", () => {
    const code = stripComments(read(ACTIONS));
    expect(code).toContain("requirePermission(PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE)");
    // Mark an image, mark the description, choose the main image, publish,
    // since 2026-12-29 publish to a linked listing on another store, and
    // since 2026-12-30 copy the backlog to the other store in batches.
    const actions = code.match(/export async function \w+Action/g) ?? [];
    expect(actions.length).toBe(6);
    expect(code.match(/await requirePublisher\(\)/g)?.length).toBe(6);
    const panel = stripComments(read(PANEL));
    expect(panel).toContain('variant="destructive"');
    expect(panel).toContain("Admin and Super Admin only");
  });

  it("gives the publish permission to Super Admin and Admin only (owner decision, 2026-12-31)", () => {
    const seed = stripComments(read("prisma/seed/auth.ts"));
    const occurrences = seed.match(/PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE/g) ?? [];
    // Super Admin receives it through ALL_PERMISSION_KEYS; the Admin role names
    // it once, on its own line, and no other role block may.
    expect(occurrences).toHaveLength(1);
    expect(seed.replace(/\s+/g, " ")).toContain(
      "Admin: [ ...PRODUCT_MANAGER_PERMISSIONS, PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE,",
    );
  });
});

describe("the restore undoes one project's publish and nothing else (DAT-01n)", () => {
  it("is gated like publishing and plans from the recorded snapshot before any write", () => {
    const code = restoreSection(stripComments(read(SERVICE)));
    expect(code).toContain("requirePublishPermission(args.actorPermissions)");
    expect(code).toContain("flagsBlockingPublish()");
    expect(code).toContain("if (!args.apply) return result;");
    const plan = code.indexOf("planListingRestore(source, live.snapshot)");
    const firstWrite = code.indexOf("productStudioPublishLog.create(");
    expect(plan).toBeGreaterThan(code.indexOf("readBigCommerceProductContent("));
    expect(firstWrite).toBeGreaterThan(code.indexOf("if (!args.apply) return result;"));
    expect(firstWrite).toBeGreaterThan(plan);
  });

  it("deletes only images this project uploaded, sets the old thumbnail first, and stops at the first failure", () => {
    const code = restoreSection(stripComments(read(SERVICE)));
    expect(code.match(/deleteBigCommerceProductImage\(\{/g)?.length).toBe(1);
    expect(code).toContain("for (const imageId of plan.deleteImageIds)");
    expect(code.indexOf("updateBigCommerceProductImage({")).toBeLessThan(
      code.indexOf("deleteBigCommerceProductImage({"),
    );
    expect(code.match(/\bbreak;/g)?.length).toBe(1);
    const rules = stripComments(read("src/server/services/product-studio/restore-plan.ts"));
    expect(rules).toContain("[...uploaded].filter((id) => liveById.has(id))");
    expect(rules).not.toMatch(/import .*integrations\/bigcommerce|fetch\(/);
  });

  it("is reachable from one script only, the dry-run-default restore", () => {
    const scripts = collectSource(join(ROOT, "scripts"))
      .filter((file) => !file.endsWith(".test.ts"))
      .filter((file) => SERVICE_IMPORT_RE.test(stripComments(readFileSync(file, "utf8"))))
      .map(rel);
    expect(scripts).toEqual(["scripts/catalog/restore-studio-listing.ts"]);
    const script = stripComments(read("scripts/catalog/restore-studio-listing.ts"));
    expect(script).toContain("apply: parsed.apply,");
    const restore = restoreSection(stripComments(read(SERVICE)));
    const step = restore.slice(restore.indexOf("const step = async"));
    expect(step.indexOf("productStudioPublishLog.create(")).toBeLessThan(
      step.indexOf("await send()"),
    );
    expect(script).toContain("restoreProductStudioListing({");
    expect(script).not.toContain("publishProductStudioProject");
  });
});

describe("publishing to a linked listing on another store (2026-12-29)", () => {
  it("is gated like publishing, needs the link and an approval, and reads the listing before writing", () => {
    const code = twinSection(stripComments(read(SERVICE)));
    expect(code).toContain("requirePublishPermission(args.actorPermissions)");
    expect(code).toContain("flagsBlockingPublish()");
    expect(code).toContain("prisma.productStudioListing.findUnique(");
    expect(code).toMatch(/refuse\(\s*"not_linked"/);
    expect(code).toMatch(/refuse\(\s*"not_approved"/);
    const firstRead = code.indexOf("readBigCommerceProductContent(");
    expect(firstRead).toBeGreaterThan(0);
    expect(code.indexOf("productStudioPublishLog.create(")).toBeGreaterThan(firstRead);
    expect(code).toContain("listingMatchesProject(before.snapshot.name, main.name)");
    expect(code).toContain("retireProductsRemovedFromStore(");
  });

  it("writes each log row before its request, removes only its own earlier copy, and stops at the first failure", () => {
    const code = twinSection(stripComments(read(SERVICE)));
    const loop = code.slice(code.indexOf("for (const [index, item] of plan.images.entries())"));
    expect(loop.indexOf("productStudioPublishLog.create(")).toBeLessThan(
      loop.indexOf("uploadBigCommerceProductImage("),
    );
    expect(code.match(/deleteBigCommerceProductImage\(\{/g)?.length).toBe(1);
    expect(loop.indexOf("uploadBigCommerceProductImage(")).toBeLessThan(
      loop.indexOf("deleteBigCommerceProductImage("),
    );
    expect(code.match(/\bbreak;/g)?.length).toBe(1);
    // It never changes the main listing's own publish marks, nor any price.
    expect(code).not.toContain("publishedAt: writtenAt");
    expect(code).not.toMatch(/price/i);
  });

  it("the main listing's description and restore read only that listing's rows", () => {
    const readOnly = stripComments(read(READ_ONLY));
    expect(readOnly).toContain(
      'where: { projectId, productId, kind: "description", status: "succeeded" }',
    );
    const restore = restoreSection(stripComments(read(SERVICE)));
    expect(restore).toContain('productId: targetProductId, status: "succeeded"');
    expect(restore).toContain("if (ok && restoringMain) {");
  });
});

describe("the backlog batch (2026-12-30)", () => {
  it("is a bounded loop a Super Admin presses, sending each project through publishToTwinListing only", () => {
    const code = backlogSection(stripComments(read(SERVICE)));
    expect(code).toContain("requirePublishPermission(args.actorPermissions)");
    expect(code).toContain("flagsBlockingPublish()");
    expect(code).toContain("MAX_TWIN_BACKLOG_BATCH");
    expect(code).toContain("await publishToTwinListing({");
    // It writes nothing to a store itself, and stops at the first failed write.
    expect(code).not.toMatch(
      /uploadBigCommerceProductImage|writeBigCommerceProductDescription|deleteBigCommerceProductImage|productStudioPublishLog\.create/,
    );
    expect(code).toContain('stoppedBecause = "write_failed"');
  });
});
