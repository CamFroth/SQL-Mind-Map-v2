const SQLMindMapWorkspace = require('./workspace');

describe('SQLMindMapWorkspace - Multi-Query Chaining & DDL Views', () => {
    test('chains reverse-ordered isolated queries (final query first, upstream producers second) without CTE name collisions', () => {
        const queries = [
            {
                id: 'q1',
                name: 'Final Dashboard Query',
                sql: `WITH base AS (
    SELECT m.customer_id, m.lifetime_spend
    FROM mart_customer_spend m
)
SELECT b.customer_id, b.lifetime_spend, c.region_name
FROM base b
INNER JOIN dim_regions c ON b.customer_id = c.region_id;`
            },
            {
                id: 'q2',
                name: 'Build Mart Spend',
                sql: `CREATE TABLE mart_customer_spend AS
WITH base AS (
    SELECT o.customer_id, o.order_amount
    FROM stg_orders o
)
SELECT customer_id, SUM(order_amount) AS lifetime_spend
FROM base
GROUP BY customer_id;`
            },
            {
                id: 'q3',
                name: 'Stage Orders',
                sql: `INSERT INTO stg_orders
SELECT r.customer_id, r.order_amount
FROM raw_orders r
WHERE r.status = 'PAID';`
            }
        ];

        const ddl = `
CREATE TABLE raw_orders (customer_id INT, order_amount DECIMAL(10,2), status VARCHAR(20));
CREATE TABLE dim_regions (region_id INT PRIMARY KEY, region_name VARCHAR(50));
`;

        const res = SQLMindMapWorkspace.buildWorkspaceLineage(queries, ddl);
        const merged = res.parsedData;

        // End-to-end lineage connects raw_orders -> stg_orders -> base__q2 -> mart_customer_spend -> base__q1 -> output__q1
        expect(merged.flows.some(f => f.source === 'raw_orders' && f.target === 'stg_orders')).toBe(true);
        expect(merged.flows.some(f => f.source === 'stg_orders' && f.target === 'base__q2')).toBe(true);
        expect(merged.flows.some(f => f.source === 'base__q2' && f.target === 'mart_customer_spend')).toBe(true);
        expect(merged.flows.some(f => f.source === 'mart_customer_spend' && f.target === 'base__q1')).toBe(true);
        expect(merged.flows.some(f => f.source === 'base__q1' && f.target === 'output__q1')).toBe(true);

        // Both CTEs named `base` stay isolated under unique scoped keys
        expect(merged.tables.base__q1).toBeDefined();
        expect(merged.tables.base__q2).toBeDefined();
        expect(merged.tables.base__q1.definedIn).toBe('Final Dashboard Query');
        expect(merged.tables.base__q2.definedIn).toBe('Build Mart Spend');
        expect(merged.tables.mart_customer_spend.definedIn).toBe('Build Mart Spend');
        expect(merged.tables.stg_orders.definedIn).toBe('Stage Orders');

        // Downstream query reading valid columns produced by upstream CTAS produces 0 missing-column errors
        const missingCols = res.auditResult.findings.filter(f => f.rule === 'Non-Existent Column');
        expect(missingCols.length).toBe(0);
    });

    test('propagates upstream query output schema so missing columns downstream are audited as Non-Existent Column', () => {
        const queries = [
            {
                id: 'q1',
                name: 'Consumer',
                sql: `SELECT s.customer_id, s.nonexistent_metric FROM stg_summary s;`
            },
            {
                id: 'q2',
                name: 'Producer',
                sql: `SELECT o.customer_id, COUNT(*) AS order_cnt INTO stg_summary FROM raw_orders o GROUP BY o.customer_id;`
            }
        ];

        const ddl = `CREATE TABLE raw_orders (customer_id INT, order_id INT);`;
        const res = SQLMindMapWorkspace.buildWorkspaceLineage(queries, ddl);
        const missingFindings = res.auditResult.findings.filter(f => f.rule === 'Non-Existent Column');

        expect(missingFindings.length).toBe(1);
        expect(missingFindings[0].column).toBe('nonexistent_metric');
        expect(missingFindings[0].queryName).toBe('Consumer');
    });

    test('extracts DDL views and stored procedures while ignoring functions and triggers, and only links referenced views transitively', () => {
        const ddl = `
CREATE TABLE raw_events (event_id INT PRIMARY KEY, user_id INT, event_type VARCHAR(30));

CREATE VIEW vw_active_events AS
SELECT event_id, user_id
FROM raw_events
WHERE event_type = 'CLICK';
GO

CREATE OR ALTER VIEW dbo.vw_user_clicks AS
SELECT user_id, COUNT(event_id) AS click_count
FROM vw_active_events
GROUP BY user_id;
GO

CREATE VIEW vw_unused_view AS
SELECT event_id FROM raw_events;
GO

CREATE OR ALTER FUNCTION dbo.fn_norm(@v INT) RETURNS INT AS BEGIN RETURN @v; END;
GO

CREATE OR ALTER PROCEDURE dbo.usp_refresh_warehouse
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO mart_unused (user_id)
    SELECT user_id FROM raw_events;
END;
GO
`;

        const extracted = SQLMindMapWorkspace.extractDDLObjects(ddl);
        expect(extracted.views.map(v => v.key)).toEqual(['vw_active_events', 'vw_user_clicks', 'vw_unused_view']);
        expect(extracted.procedures.map(p => p.key)).toEqual(['usp_refresh_warehouse']);
        expect(extracted.ignoredRoutines).toContain('fn_norm');

        // Query references vw_user_clicks, which transitively references vw_active_events, while vw_unused_view stays unlinked
        const queries = [
            {
                id: 'q1',
                name: 'Click Report',
                sql: `SELECT v.user_id, v.click_count FROM vw_user_clicks v;`
            }
        ];

        const res = SQLMindMapWorkspace.buildWorkspaceLineage(queries, ddl);
        expect(res.includedViewKeys).toEqual(['vw_user_clicks', 'vw_active_events']);
        expect(res.includedProcKeys).toEqual([]);
        expect(res.parsedData.tables.vw_user_clicks.type).toBe('view');
        expect(res.parsedData.tables.vw_active_events.type).toBe('view');
        expect(res.parsedData.tables.vw_unused_view).toBeUndefined();
        expect(res.parsedData.flows.some(f => f.source === 'raw_events' && f.target === 'vw_active_events')).toBe(true);
        expect(res.parsedData.flows.some(f => f.source === 'vw_active_events' && f.target === 'vw_user_clicks')).toBe(true);
        expect(res.parsedData.flows.some(f => f.source === 'vw_user_clicks' && f.target === 'output__q1')).toBe(true);
    });

    test('toggles unreferenced stored procedure upstream lineage on and off while always preserving explicitly EXEC-called procedures', () => {
        const ddl = `
CREATE TABLE raw_orders (order_id INT PRIMARY KEY, customer_id INT, amount DECIMAL(10,2));
CREATE TABLE stg_orders (order_id INT, customer_id INT, amount DECIMAL(10,2));
CREATE TABLE mart_sales (customer_id INT, total_sales DECIMAL(12,2));
CREATE TABLE audit_log (log_id INT);

CREATE PROCEDURE dbo.usp_stage_orders
AS
BEGIN
    SET NOCOUNT ON;
    TRUNCATE TABLE stg_orders;
    INSERT INTO stg_orders (order_id, customer_id, amount)
    SELECT r.order_id, r.customer_id, r.amount
    FROM raw_orders r;
END;
GO

CREATE OR ALTER PROCEDURE dbo.usp_build_mart (@min_amount DECIMAL(10,2) = 0)
AS
BEGIN
    SET NOCOUNT ON;
    WITH cleaned AS (
        SELECT customer_id, amount FROM stg_orders WHERE amount >= @min_amount
    )
    INSERT INTO mart_sales (customer_id, total_sales)
    SELECT customer_id, SUM(amount) AS total_sales
    FROM cleaned
    GROUP BY customer_id;
END;
GO

CREATE PROCEDURE dbo.usp_explicit_proc
AS
BEGIN
    INSERT INTO audit_log (log_id) SELECT order_id FROM raw_orders;
END;
GO
`;

        const queries = [
            {
                id: 'q1',
                name: 'Dashboard Read',
                sql: `SELECT m.customer_id, m.total_sales FROM mart_sales m;`
            }
        ];

        // 1. Default / toggle ON: both unreferenced procedures defining mart_sales <- stg_orders <- raw_orders are included
        const shownRes = SQLMindMapWorkspace.buildWorkspaceLineage(queries, ddl, { includeUnreferencedDeps: true });
        expect(shownRes.includedProcKeys).toEqual(['usp_build_mart', 'usp_stage_orders']);
        expect(shownRes.unreferencedProcKeys.sort()).toEqual(['usp_build_mart', 'usp_stage_orders']);
        expect(shownRes.parsedData.flows.some(f => f.source === 'raw_orders' && f.target === 'stg_orders')).toBe(true);
        expect(shownRes.parsedData.flows.some(f => f.source === 'stg_orders' && f.target === 'cleaned__p_usp_build_mart')).toBe(true);
        expect(shownRes.parsedData.flows.some(f => f.source === 'cleaned__p_usp_build_mart' && f.target === 'mart_sales')).toBe(true);
        expect(shownRes.parsedData.flows.some(f => f.source === 'mart_sales' && f.target === 'output__q1')).toBe(true);
        expect(shownRes.parsedData.tables.mart_sales.definedIn).toBe('usp_build_mart (Stored Proc)');
        // Procedures that write permanent tables should not leave a bogus main_query_output node
        expect(Object.keys(shownRes.parsedData.tables).some(k => k.includes('p_usp_build_mart') && shownRes.parsedData.tables[k].type === 'output')).toBe(false);

        // 2. Toggle OFF: unreferenced procedures are hidden and mart_sales stays a leaf table
        const hiddenRes = SQLMindMapWorkspace.buildWorkspaceLineage(queries, ddl, { includeUnreferencedDeps: false });
        expect(hiddenRes.includedProcKeys).toEqual([]);
        expect(hiddenRes.unreferencedProcKeys.sort()).toEqual(['usp_build_mart', 'usp_stage_orders']);
        expect(hiddenRes.parsedData.tables.raw_orders).toBeUndefined();
        expect(hiddenRes.parsedData.tables.stg_orders).toBeUndefined();
        expect(hiddenRes.parsedData.flows).toEqual([{ source: 'mart_sales', target: 'main_query_output', flowType: 'Data Flow', queryId: 'q1' }]);

        // 3. Explicit EXEC reference stays included even when includeUnreferencedDeps is false
        const withExec = [
            { id: 'q1', name: 'Run Audit', sql: `EXEC dbo.usp_explicit_proc;\nSELECT log_id FROM audit_log;` }
        ];
        const execRes = SQLMindMapWorkspace.buildWorkspaceLineage(withExec, ddl, { includeUnreferencedDeps: false });
        expect(execRes.includedProcKeys).toEqual(['usp_explicit_proc']);
        expect(execRes.parsedData.flows.some(f => f.source === 'raw_orders' && f.target === 'audit_log')).toBe(true);
    });
});
