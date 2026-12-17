/**
 * The id shared by the bulk decision form and the tick boxes that belong to
 * it. Kept in a plain module: the form is a client component and the table is
 * rendered on the server, and a server component that imports a constant from
 * a client module is handed a reference, not the value.
 */
export const BULK_FORM_ID = "supplier-update-bulk";
