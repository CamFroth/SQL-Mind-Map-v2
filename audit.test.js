const SQLMindMapParser = require('./parser');
const SQLMindMapAudit = require('./audit');

function runAudit(sql, ddl = '') {
    const ddlSchemas = SQLMindMapParser.parseDDL(ddl);
    const parsed = SQLMindMapParser.parseSQL(sql, ddlSchemas);
    return SQLMindMapAudit.auditSQL(sql, parsed, ddlSchemas);
}

describe('SQLMindMapAudit - Query Audit & Optimisation Engine', () => {
    describe('Category 1: CTE & Column Pruning', () => {
        test('detects unused CTE columns including first CTE, aliased columns, and transitive chains while preserving WHERE/GROUP BY/ORDER BY consumers', () => {
            const sql = `WITH first_cte AS (
    SELECT
        c.customer_id,
        c.email AS unused_first_email,
        c.region_code,
        c.signup_tier
    FROM customers c
),
second_cte AS (
    SELECT
        f.customer_id,
        f.signup_tier AS dead_tier_alias
    FROM first_cte f
    WHERE f.region_code = 'AU'
)
SELECT
    s.customer_id
FROM second_cte s
ORDER BY s.customer_id;`;

            const res = runAudit(sql);

            // `region_code` is used in second_cte WHERE -> MUST NOT be flagged unused
            expect(res.unusedCteCols.has('first_cte.region_code')).toBe(false);
            // `customer_id` is used in SELECT + ORDER BY -> MUST NOT be flagged unused
            expect(res.unusedCteCols.has('first_cte.customer_id')).toBe(false);
            expect(res.unusedCteCols.has('second_cte.customer_id')).toBe(false);

            // `unused_first_email` in first_cte (the very first CTE after WITH) is unused
            expect(res.unusedCteCols.has('first_cte.unused_first_email')).toBe(true);
            // `dead_tier_alias` in second_cte is unused -> transitively makes `first_cte.signup_tier` unused too!
            expect(res.unusedCteCols.has('second_cte.dead_tier_alias')).toBe(true);
            expect(res.unusedCteCols.has('first_cte.signup_tier')).toBe(true);

            // Auto-pruned SQL must re-parse cleanly with zero remaining unused CTE columns
            const refactored = SQLMindMapAudit.generateAuditedSQL(sql, res, 'cte', true);
            const reAudit = runAudit(refactored.query);
            expect(reAudit.unusedCteCols.size).toBe(0);
            expect(reAudit.byCategory.cte.length).toBe(0);
        });

        test('detects completely unreferenced CTEs and prunes them cleanly without dangling commas', () => {
            const sql = `WITH active_cte AS (
    SELECT id, name FROM accounts
),
orphan_cte AS (
    SELECT id FROM legacy_accounts
)
SELECT a.id, a.name
FROM active_cte a;`;

            const res = runAudit(sql);
            expect(res.deadCtes.has('orphan_cte')).toBe(true);
            expect(res.deadCtes.has('active_cte')).toBe(false);

            const refactored = SQLMindMapAudit.generateAuditedSQL(sql, res, 'cte', true);
            const reparsed = SQLMindMapParser.parseSQL(refactored.query, {});
            expect(reparsed.tables.active_cte).toBeDefined();
            expect(reparsed.tables.orphan_cte).toBeUndefined();
        });
    });

    describe('Category 2: Duplicate Scans & Redundant Joins', () => {
        test('detects duplicate base table scans and elevates severity when WHERE predicates overlap', () => {
            const sql = `WITH recent_orders AS (
    SELECT o.order_id, o.customer_id, o.total_amount
    FROM orders o
    WHERE o.status = 'COMPLETED'
),
order_totals AS (
    SELECT o.customer_id, SUM(o.total_amount) AS lifetime_spend
    FROM orders o
    WHERE o.status = 'COMPLETED'
    GROUP BY o.customer_id
)
SELECT r.order_id, t.lifetime_spend
FROM recent_orders r
JOIN order_totals t ON r.customer_id = t.customer_id;`;

            const res = runAudit(sql);
            const dupScan = res.byCategory.scans.find(f => f.rule === 'Duplicate Base Table Scan' && f.table === 'orders');
            expect(dupScan).toBeDefined();
            expect(dupScan.severity).toBe('high');
            expect(dupScan.message).toMatch(/repeats filter predicates/i);
        });

        test('detects Unused LEFT JOIN and Join-Key-Only Redundant Join', () => {
            const sql = `WITH order_totals AS (
    SELECT
        o.customer_id,
        c.customer_id AS duplicate_cust_id,
        SUM(o.total_amount) AS spend
    FROM orders o
    INNER JOIN customers c ON o.customer_id = c.customer_id
    LEFT JOIN promotions p ON o.promo_id = p.promo_id
    GROUP BY o.customer_id, c.customer_id
)
SELECT customer_id, spend FROM order_totals;`;

            const res = runAudit(sql);
            const unusedLeft = res.byCategory.scans.find(f => f.rule === 'Unused LEFT JOIN' && f.table === 'promotions');
            const keyOnly = res.byCategory.scans.find(f => f.rule === 'Join-Key-Only Redundant Join' && f.table === 'customers');

            expect(unusedLeft).toBeDefined();
            expect(unusedLeft.severity).toBe('high');
            expect(keyOnly).toBeDefined();
        });
    });

    describe('Category 3: Diamond Joins & Aggregate-Then-Rejoin', () => {
        test('distinguishes true Diamond / Loop Re-Join from Aggregate-Then-Rejoin window candidate', () => {
            const loopSql = `WITH enriched AS (
    SELECT o.order_id, o.customer_id, c.full_name
    FROM orders o
    INNER JOIN customers c ON o.customer_id = c.customer_id
)
SELECT e.order_id, e.full_name, c2.country_code
FROM enriched e
LEFT JOIN customers c2 ON e.customer_id = c2.customer_id;`;

            const loopRes = runAudit(loopSql);
            expect(loopRes.byCategory.diamond.some(f => f.rule === 'Diamond / Loop Re-Join' && f.table === 'customers')).toBe(true);

            const aggRejoinSql = `WITH cust_totals AS (
    SELECT customer_id, SUM(total_amount) AS total_spent
    FROM orders
    GROUP BY customer_id
)
SELECT o.order_id, ct.total_spent
FROM cust_totals ct
INNER JOIN orders o ON ct.customer_id = o.customer_id;`;

            const aggRes = runAudit(aggRejoinSql);
            expect(aggRes.byCategory.diamond.some(f => f.rule === 'Aggregate-Then-Rejoin' && f.table === 'orders')).toBe(true);
        });

        test('does not false-positive Diamond Join when driving FROM table is joined to a filtered LEFT JOIN CTE', () => {
            const bomPatternSql = `WITH recent_alerts AS (
    SELECT s.station_id, COUNT(*) AS alert_cnt
    FROM weather_stations s
    INNER JOIN alerts a ON s.station_id = a.station_id
    GROUP BY s.station_id
)
SELECT ws.station_id, ws.station_name, ra.alert_cnt
FROM weather_stations ws
LEFT JOIN recent_alerts ra ON ws.station_id = ra.station_id;`;

            const res = runAudit(bomPatternSql);
            expect(res.byCategory.diamond.length).toBe(0);
        });
    });

    describe('Category 4: SARGability (Index-Seek Blockers)', () => {
        test('flags function-wrapped columns, leading wildcard LIKE, and LHS column arithmetic while allowing SARGable RHS functions', () => {
            const sql = `SELECT
    o.order_id,
    o.customer_name
FROM orders o
WHERE YEAR(o.order_date) = 2026
  AND o.customer_name LIKE '%smith'
  AND o.total_amount * 1.1 > 500
  AND o.created_at >= DATEADD(day, -7, GETDATE());`;

            const res = runAudit(sql);
            const sargRules = res.byCategory.sarg.map(f => f.rule);
            expect(sargRules).toContain('Non-SARGable YEAR() on Column');
            expect(sargRules).toContain('Leading Wildcard LIKE');
            expect(sargRules).toContain('Column Arithmetic in Predicate');
            // DATEADD(day, -7, GETDATE()) has no column inside, so only 3 SARG findings total
            expect(res.byCategory.sarg.length).toBe(3);
        });
    });

    describe('Category 5: SQL Semantics, Set & Schema Anti-Patterns', () => {
        test('detects LEFT JOIN nullified by WHERE, SELECT *, UNION without ALL, NOT IN subquery, CTE ORDER BY without TOP, Comma Join, and DDL Type Mismatch', () => {
            const ddl = `
CREATE TABLE orders (order_id INT PRIMARY KEY, customer_code VARCHAR(20));
CREATE TABLE customers (customer_code NVARCHAR(20) PRIMARY KEY, status VARCHAR(10));
CREATE TABLE telemetry (order_id INT, reading DECIMAL(10,2));
CREATE TABLE regions (region_id INT);
`;
            const sql = `WITH bad_cte AS (
    SELECT o.order_id, o.customer_code
    FROM orders o, regions r
    ORDER BY o.order_id
),
unioned_cte AS (
    SELECT order_id, customer_code FROM bad_cte
    UNION
    SELECT order_id, customer_code FROM orders
)
SELECT *
FROM unioned_cte u
INNER JOIN customers c ON u.customer_code = c.customer_code
LEFT JOIN telemetry t ON u.order_id = t.order_id
WHERE t.reading > 10
  AND u.order_id NOT IN (SELECT b.order_id FROM bad_cte b);`;

            const res = runAudit(sql, ddl);
            const semRules = res.byCategory.semantics.map(f => f.rule);

            expect(semRules).toContain('LEFT JOIN Nullified by WHERE');
            expect(semRules).toContain('SELECT * Wildcard Projection');
            expect(semRules).toContain('UNION Without ALL');
            expect(semRules).toContain('NOT IN (SELECT ...) Null Trap');
            expect(semRules).toContain('Invalid ORDER BY in CTE');
            expect(semRules).toContain('Legacy Comma Join');
            expect(semRules).toContain('Join Key Type Mismatch (CONVERT_IMPLICIT)');
        });

        test('flags Non-Existent Column on DDL base tables, CTEs, unqualified references, and inline CREATE TABLE while suggesting close matches and marking missing columns downstream', () => {
            const ddl = `
CREATE TABLE customers (
    customer_id INT PRIMARY KEY,
    first_name VARCHAR(60),
    last_name VARCHAR(60),
    email VARCHAR(150)
);`;
            const sql = `WITH cust_step AS (
    SELECT
        c.customer_id,
        c.fist_name,
        c.ghost_field AS aliased_ghost
    FROM customers c
    WHERE c.non_existent_filter = 1
)
SELECT
    cs.customer_id,
    cs.fist_name,
    cs.aliased_ghost,
    cs.not_projected_in_cte
FROM cust_step cs;`;

            const ddlSchemas = SQLMindMapParser.parseDDL(ddl);
            const parsed = SQLMindMapParser.parseSQL(sql, ddlSchemas);
            const res = SQLMindMapAudit.auditSQL(sql, parsed, ddlSchemas);

            const missingFindings = res.byCategory.semantics.filter(f => f.rule === 'Non-Existent Column');
            const missingCols = missingFindings.map(f => f.column);

            // Caught missing columns on base table `customers` (SELECT + WHERE) AND missing column on CTE `cust_step`!
            expect(missingCols).toContain('fist_name');
            expect(missingCols).toContain('ghost_field');
            expect(missingCols).toContain('non_existent_filter');
            expect(missingCols).toContain('not_projected_in_cte');

            // Typo suggestion recommends `first_name` for `fist_name`
            const typoFinding = missingFindings.find(f => f.column === 'fist_name');
            expect(typoFinding.severity).toBe('high');
            expect(typoFinding.suggestion).toMatch(/first_name/);

            // Missing columns are marked `isMissing: true` both on the CTE and propagated down to Final Query Result
            expect(parsed.tables.cust_step.columns.find(c => c.name === 'fist_name').isMissing).toBe(true);
            expect(parsed.tables.main_query_output.columns.find(c => c.name === 'fist_name').isMissing).toBe(true);
            expect(parsed.tables.main_query_output.columns.find(c => c.name === 'aliased_ghost').isMissing).toBe(true);
            expect(parsed.tables.main_query_output.columns.find(c => c.name === 'not_projected_in_cte').isMissing).toBe(true);
            expect(parsed.tables.main_query_output.columns.find(c => c.name === 'customer_id').isMissing).toBe(false);
        });

        test('flags unqualified non-existent columns when all tables in scope have DDL, without false-positiving when a DDL-less table or derived subquery alias is in scope', () => {
            const sqlWithInlineDDL = `
CREATE TABLE products (product_id INT PRIMARY KEY, product_name VARCHAR(100), price DECIMAL(10,2));
SELECT product_id, missing_unqualified_col
FROM products
ORDER BY product_id;`;

            const res1 = runAudit(sqlWithInlineDDL);
            const m1 = res1.byCategory.semantics.filter(f => f.rule === 'Non-Existent Column');
            expect(m1.length).toBe(1);
            expect(m1[0].column).toBe('missing_unqualified_col');

            // Joined with an unknown (no-DDL) table -> unqualified column could come from unknown_tbl, so 0 false positives
            const sqlOpenWorld = `
CREATE TABLE products (product_id INT PRIMARY KEY, product_name VARCHAR(100));
SELECT product_id, external_col
FROM products p
INNER JOIN unknown_tbl u ON p.product_id = u.product_id;`;

            const res2 = runAudit(sqlOpenWorld);
            expect(res2.byCategory.semantics.filter(f => f.rule === 'Non-Existent Column').length).toBe(0);

            // Derived subquery computing new alias `computed_total` must not false-positive against `products`
            const sqlDerived = `
CREATE TABLE products (product_id INT PRIMARY KEY, price DECIMAL(10,2));
SELECT sub.product_id, sub.computed_total
FROM (SELECT p.product_id, SUM(p.price) AS computed_total FROM products p GROUP BY p.product_id) sub;`;

            const res3 = runAudit(sqlDerived);
            expect(res3.byCategory.semantics.filter(f => f.rule === 'Non-Existent Column').length).toBe(0);
        });
    });
});

