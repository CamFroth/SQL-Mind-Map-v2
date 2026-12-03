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

    test('extracts DDL views while ignoring stored procedures and only links referenced views transitively', () => {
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

CREATE OR ALTER PROCEDURE dbo.usp_refresh_warehouse
AS
BEGIN
    SET NOCOUNT ON;
    SELECT * FROM raw_events;
END;
GO
`;

        const extracted = SQLMindMapWorkspace.extractDDLObjects(ddl);
        expect(extracted.views.map(v => v.key)).toEqual(['vw_active_events', 'vw_user_clicks', 'vw_unused_view']);
        expect(extracted.ignoredRoutines).toContain('usp_refresh_warehouse');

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
        expect(res.parsedData.tables.vw_user_clicks.type).toBe('view');
        expect(res.parsedData.tables.vw_active_events.type).toBe('view');
        expect(res.parsedData.tables.vw_unused_view).toBeUndefined();
        expect(res.parsedData.flows.some(f => f.source === 'raw_events' && f.target === 'vw_active_events')).toBe(true);
        expect(res.parsedData.flows.some(f => f.source === 'vw_active_events' && f.target === 'vw_user_clicks')).toBe(true);
        expect(res.parsedData.flows.some(f => f.source === 'vw_user_clicks' && f.target === 'output__q1')).toBe(true);
    });
});
