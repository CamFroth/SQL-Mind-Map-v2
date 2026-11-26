const SQLMindMapParser = require('./parser');

describe('SQLMindMapParser', () => {

    // =========================================================================
    // 1. Core SELECT & CTE Basics
    // =========================================================================
    describe('Core SELECT & CTE Basics', () => {
        test('parses basic SELECT queries', () => {
            const sql = 'SELECT first_name FROM customers';
            const ddl = 'CREATE TABLE customers (first_name VARCHAR);';
            const schemas = SQLMindMapParser.parseDDL(ddl);
            const parsed = SQLMindMapParser.parseSQL(sql, schemas);
            
            expect(parsed.tables['main_query_output']).toBeDefined();
            expect(parsed.tables['main_query_output'].columns[0].name).toBe('first_name');
            expect(parsed.flows.some(f => f.source === 'customers' && f.target === 'main_query_output')).toBe(true);
        });

        test('handles CTEs properly', () => {
            const sql = `
                WITH recent_orders AS (
                    SELECT order_id, customer_id FROM orders WHERE date > '2023-01-01'
                )
                SELECT r.order_id, c.first_name 
                FROM recent_orders r
                JOIN customers c ON r.customer_id = c.id;
            `;
            const parsed = SQLMindMapParser.parseSQL(sql, {});
            
            expect(parsed.ctes).toBeDefined();
            expect(Object.keys(parsed.ctes).includes('recent_orders')).toBe(true);
            expect(parsed.flows.some(f => f.source === 'recent_orders' && f.target === 'main_query_output')).toBe(true);
        });

        test('handles nested strings correctly', () => {
            const sql = `
                SELECT id, 'This is a ''nested'' string' AS col1, "Double ""quoted"" string" AS col2
                FROM dummy
            `;
            const parsed = SQLMindMapParser.parseSQL(sql, {});
            expect(parsed.tables['main_query_output']).toBeDefined();
            expect(parsed.tables['main_query_output'].columns.some(c => c.name === 'col1')).toBe(true);
            expect(parsed.tables['main_query_output'].columns.some(c => c.name === 'col2')).toBe(true);
        });
    });

    // =========================================================================
    // 2. Tokenizer & Script Splitting (splitBulkScript)
    // =========================================================================
    describe('Script Splitting & Batch Delimiters', () => {
        test('preserves semicolons within escaped quotes and bracketed identifiers', () => {
            const sql = "SELECT 'it''s; here' AS col1, [O'Brien; Name] AS col2 FROM a; SELECT 1 FROM b;";
            const stmts = SQLMindMapParser.splitBulkScript(sql);
            expect(stmts.length).toBe(2);
            expect(stmts[0]).toContain("'it''s; here'");
            expect(stmts[0]).toContain("[O'Brien; Name]");
            expect(stmts[1]).toContain('SELECT 1 FROM b');
        });

        test('handles case-insensitive GO batch separators and EOF GO', () => {
            const sql = "CREATE TABLE a (id INT)\nGO\nCREATE TABLE b (id INT)\ngo\nCREATE TABLE c (id INT)\r\nGO\r\nSELECT 1\nGO";
            const stmts = SQLMindMapParser.splitBulkScript(sql);
            expect(stmts.length).toBe(4);
            expect(stmts[0]).toBe('CREATE TABLE a (id INT)');
            expect(stmts[1]).toBe('CREATE TABLE b (id INT)');
            expect(stmts[2]).toBe('CREATE TABLE c (id INT)');
            expect(stmts[3]).toBe('SELECT 1');
        });

        test('does not prematurely split multi-statement stored procedures with BEGIN...END', () => {
            const sql = `
CREATE PROCEDURE dbo.sp_process_orders AS
BEGIN
    INSERT INTO order_archive (id) SELECT id FROM orders WHERE status = 'Closed';
    DELETE FROM orders WHERE status = 'Closed';
    UPDATE stats SET last_run = GETDATE();
END;
SELECT 1 FROM sync;
            `;
            const stmts = SQLMindMapParser.splitBulkScript(sql);
            expect(stmts.length).toBe(2);
            expect(stmts[0]).toContain('CREATE PROCEDURE dbo.sp_process_orders');
            expect(stmts[0]).toContain('INSERT INTO order_archive');
            expect(stmts[0]).toContain('DELETE FROM orders');
            expect(stmts[1].trim()).toBe('SELECT 1 FROM sync');
        });
    });

    // =========================================================================
    // 3. DDL Parsing (parseDDL)
    // =========================================================================
    describe('DDL Parsing (parseDDL)', () => {
        test('parses inline PRIMARY KEY and inline UNIQUE constraints without dropping columns', () => {
            const ddl = `
                CREATE TABLE users (
                    id INT PRIMARY KEY,
                    code VARCHAR(50) PRIMARY KEY,
                    email VARCHAR(100) UNIQUE,
                    active BIT NOT NULL
                );
            `;
            const schemas = SQLMindMapParser.parseDDL(ddl);
            expect(schemas.users).toBeDefined();
            const cols = schemas.users.columns;
            expect(cols.length).toBe(4);

            const idCol = cols.find(c => c.name === 'id');
            expect(idCol.isPK).toBe(true);
            expect(idCol.isUnique).toBe(false);

            const codeCol = cols.find(c => c.name === 'code');
            expect(codeCol.isPK).toBe(true);

            const emailCol = cols.find(c => c.name === 'email');
            expect(emailCol.isPK).toBe(false);
            expect(emailCol.isUnique).toBe(true);

            const activeCol = cols.find(c => c.name === 'active');
            expect(activeCol.isPK).toBe(false);
            expect(activeCol.isUnique).toBe(false);
        });

        test('parses composite PK, composite FK, and multi-parameter types like DECIMAL(10, 2)', () => {
            const ddl = `
                CREATE TABLE parent (
                    p_id1 INT,
                    p_id2 INT,
                    CONSTRAINT pk_parent PRIMARY KEY (p_id1, p_id2)
                );
                CREATE TABLE child (
                    c_id INT IDENTITY(1,1),
                    f_id1 INT,
                    f_id2 INT,
                    amount DECIMAL(10, 2),
                    [Full Name] NVARCHAR(50),
                    CONSTRAINT fk_parent FOREIGN KEY (f_id1, f_id2) REFERENCES parent (p_id1, p_id2)
                );
            `;
            const schemas = SQLMindMapParser.parseDDL(ddl);
            expect(schemas.parent).toBeDefined();
            expect(schemas.child).toBeDefined();

            const p1 = schemas.parent.columns.find(c => c.name === 'p_id1');
            const p2 = schemas.parent.columns.find(c => c.name === 'p_id2');
            expect(p1.isPK).toBe(true);
            expect(p1.isCompositePK).toBe(true);
            expect(p2.isPK).toBe(true);
            expect(p2.isCompositePK).toBe(true);

            const f1 = schemas.child.columns.find(c => c.name === 'f_id1');
            const f2 = schemas.child.columns.find(c => c.name === 'f_id2');
            expect(f1.isFK).toBe(true);
            expect(f1.references).toBe('parent(p_id1)');
            expect(f2.isFK).toBe(true);
            expect(f2.references).toBe('parent(p_id2)');

            const amt = schemas.child.columns.find(c => c.name === 'amount');
            expect(amt.type).toBe('DECIMAL(10,2)');

            const fn = schemas.child.columns.find(c => c.name === 'full name');
            expect(fn.type).toBe('NVARCHAR(50)');
        });

        test('preserves rawDDL offset correctly even when comments precede CREATE TABLE', () => {
            const ddl = `-- Top-level copyright header comment\n/* Multi-line header */\nCREATE TABLE sample (id INT);`;
            const schemas = SQLMindMapParser.parseDDL(ddl);
            expect(schemas.sample).toBeDefined();
            expect(schemas.sample.rawDDL.trim()).toBe('CREATE TABLE sample (id INT)');
        });

        test('registers both schema-qualified and short table names', () => {
            const ddl = 'CREATE TABLE dbo.orders (id INT); CREATE TABLE sales.orders (id INT, total INT);';
            const schemas = SQLMindMapParser.parseDDL(ddl);
            expect(schemas['dbo.orders']).toBeDefined();
            expect(schemas['sales.orders']).toBeDefined();
            expect(schemas['orders']).toBeDefined();
            expect(schemas['sales.orders'].columns.length).toBe(2);
        });

        test('handles CREATE UNIQUE INDEX by setting isUnique without setting isPK', () => {
            const ddl = `
                CREATE TABLE products (sku VARCHAR(20), name VARCHAR(50));
                CREATE UNIQUE NONCLUSTERED INDEX ix_sku ON products (sku);
            `;
            const schemas = SQLMindMapParser.parseDDL(ddl);
            const sku = schemas.products.columns.find(c => c.name === 'sku');
            expect(sku.isUnique).toBe(true);
            expect(sku.isPK).toBe(false);
        });
    });

    // =========================================================================
    // 4. Joins & Table Dependencies
    // =========================================================================
    describe('Join Analysis & Conditions', () => {
        test('extracts exact join condition and assigns source/target tables properly', () => {
            const sql = 'SELECT a.x, b.y FROM table_a a LEFT JOIN table_b b ON a.id = b.id';
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.joins.length).toBe(1);
            expect(parsed.joins[0].source).toBe('table_a');
            expect(parsed.joins[0].target).toBe('table_b');
            expect(parsed.joins[0].joinType).toBe('LEFT JOIN');
            expect(parsed.joins[0].condition).toBe('a.id = b.id');
        });

        test('identifies comma joins', () => {
            const sql = 'SELECT a.x, b.y FROM table_a a, table_b b WHERE a.id = b.id';
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(Object.keys(parsed.tables)).toContain('table_a');
            expect(Object.keys(parsed.tables)).toContain('table_b');
            expect(parsed.joins.some(j => j.joinType === 'COMMA JOIN')).toBe(true);
        });

        test('normalizes complex join types including LEFT OUTER JOIN and CROSS APPLY', () => {
            const sql = `
                SELECT o.id, c.name, s.item 
                FROM orders o 
                LEFT OUTER JOIN customers c ON o.cust_id = c.id
                CROSS APPLY STRING_SPLIT(o.tags, ',') s;
            `;
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.joins.some(j => j.joinType === 'LEFT OUTER JOIN')).toBe(true);
            expect(parsed.flows.some(f => f.source === 'string_split' && f.flowType === 'Apply Flow')).toBe(true);
        });

        test('strips table hints like WITH (NOLOCK) without corrupting aliases', () => {
            const sql = 'SELECT a.val FROM inventory a WITH (NOLOCK) JOIN warehouse b WITH (NOLOCK) ON a.w_id = b.id';
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.aliasMap['a']).toBe('inventory');
            expect(parsed.aliasMap['b']).toBe('warehouse');
        });
    });

    // =========================================================================
    // 5. Column Lineage & Expression Parsing
    // =========================================================================
    describe('Column Lineage & Expressions', () => {
        test('guarantees bidirectional sourceCols and srcCols compatibility', () => {
            const sql = 'SELECT a.price * a.qty AS total_amount FROM line_items a';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const totalCol = parsed.tables.main_query_output.columns.find(c => c.name === 'total_amount');
            
            expect(totalCol).toBeDefined();
            expect(totalCol.sourceCols).toBeDefined();
            expect(totalCol.srcCols).toBeDefined();
            expect(totalCol.sourceCols).toEqual(totalCol.srcCols);
            expect(totalCol.srcTables).toContain('line_items');
            expect(totalCol.sourceCols.length).toBe(2);
        });

        test('preserves sources across UNION ALL with expression arm', () => {
            const sql = 'SELECT a.x + 1 AS v FROM t1 a UNION ALL SELECT b.y AS v FROM t2 b';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const col = parsed.tables.main_query_output.columns.find(c => c.name === 'v');
            
            expect(col).toBeDefined();
            expect(col.srcTables).toContain('t1');
            expect(col.srcTables).toContain('t2');
            expect(col.unionSources.some(s => s.srcTable === 't1' && s.srcCol === 'x')).toBe(true);
            expect(col.unionSources.some(s => s.srcTable === 't2' && s.srcCol === 'y')).toBe(true);
        });

        test('does not truncate column names containing keyword substrings (valid_from, reunion)', () => {
            const sql = 'SELECT valid_from, reunion, from_date FROM logs';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const names = parsed.tables.main_query_output.columns.map(c => c.name);
            expect(names).toContain('valid_from');
            expect(names).toContain('reunion');
            expect(names).toContain('from_date');
        });

        test('does not leak string literals, function names, or CAST types into sourceCols', () => {
            const sql = "SELECT CASE WHEN status = 'Active Member' THEN 1 ELSE 0 END AS is_active, CAST(created_at AS VARCHAR) AS date_str FROM members";
            const parsed = SQLMindMapParser.parseSQL(sql);
            
            const activeCol = parsed.tables.main_query_output.columns.find(c => c.name === 'is_active');
            expect(activeCol.sourceCols.map(s => s.srcCol)).toEqual(['status']);
            expect(activeCol.sourceCols.some(s => s.srcCol === 'active' || s.srcCol === 'member')).toBe(false);

            const dateCol = parsed.tables.main_query_output.columns.find(c => c.name === 'date_str');
            expect(dateCol.sourceCols.map(s => s.srcCol)).toEqual(['created_at']);
            expect(dateCol.sourceCols.some(s => s.srcCol === 'varchar')).toBe(false);
        });

        test('handles window functions with implicit alias', () => {
            const sql = 'SELECT ROW_NUMBER() OVER (PARTITION BY dept_id ORDER BY salary DESC) rank_num FROM employees';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const rankCol = parsed.tables.main_query_output.columns.find(c => c.name === 'rank_num');
            expect(rankCol).toBeDefined();
            expect(rankCol.calcType).toBe('WINDOW');
            expect(rankCol.sourceCols.map(s => s.srcCol)).toContain('dept_id');
            expect(rankCol.sourceCols.map(s => s.srcCol)).toContain('salary');
        });
    });

    // =========================================================================
    // 6. Deep CTEs, Star Expansion & CTE Column Lists
    // =========================================================================
    describe('CTEs & Deep Star Expansion', () => {
        test('supports CTE explicit column lists: WITH c (p, q) AS (...)', () => {
            const sql = 'WITH c (p, q) AS (SELECT a, b FROM t) SELECT p, q FROM c';
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.ctes.c).toBeDefined();
            expect(parsed.flows.some(f => f.source === 't' && f.target === 'c')).toBe(true);
            expect(parsed.flows.some(f => f.source === 'c' && f.target === 'main_query_output')).toBe(true);
        });

        test('expands star through deep CTE chains (>3 levels)', () => {
            const sql = `
                WITH 
                    c1 AS (SELECT * FROM base_tbl),
                    c2 AS (SELECT * FROM c1),
                    c3 AS (SELECT * FROM c2),
                    c4 AS (SELECT * FROM c3)
                SELECT * FROM c4;
            `;
            const ddl = 'CREATE TABLE base_tbl (col_alpha INT, col_beta VARCHAR(20));';
            const schemas = SQLMindMapParser.parseDDL(ddl);
            const parsed = SQLMindMapParser.parseSQL(sql, schemas);
            
            const cols = parsed.tables.main_query_output.columns.map(c => c.name);
            expect(cols).toContain('col_alpha');
            expect(cols).toContain('col_beta');
            expect(cols.includes('*')).toBe(false);
        });

        test('supports recursive CTEs without creating infinite self-dependencies', () => {
            const sql = `
                WITH RECURSIVE subordinates AS (
                    SELECT emp_id, manager_id FROM employees WHERE manager_id IS NULL
                    UNION ALL
                    SELECT e.emp_id, e.manager_id FROM employees e JOIN subordinates s ON e.manager_id = s.emp_id
                )
                SELECT * FROM subordinates;
            `;
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.ctes.subordinates).toBeDefined();
            expect(parsed.flows.some(f => f.source === 'subordinates' && f.target === 'main_query_output')).toBe(true);
        });
    });

    // =========================================================================
    // 7. Bulk Processing, Views & Functions (processBulkScript)
    // =========================================================================
    describe('Bulk Processing, Views & Functions', () => {
        test('detects views with WITH SCHEMABINDING and column lists', () => {
            const bulkSql = `
                CREATE VIEW dbo.v_orders WITH SCHEMABINDING AS SELECT order_id FROM dbo.orders;
                CREATE OR ALTER VIEW v_users (u_id, u_name) AS SELECT id, name FROM users;
            `;
            const stmts = SQLMindMapParser.splitBulkScript(bulkSql);
            const registry = SQLMindMapParser.processBulkScript(stmts);
            
            expect(registry.views['v_orders']).toBeDefined();
            expect(registry.views['v_orders'].dependencies).toContain('orders');
            expect(registry.views['v_users']).toBeDefined();
            expect(registry.views['v_users'].dependencies).toContain('users');
        });

        test('registers CREATE FUNCTION into registry.functions with dependencies', () => {
            const bulkSql = `
                CREATE FUNCTION dbo.fn_get_customer_sales(@cust_id INT)
                RETURNS TABLE
                AS
                RETURN (
                    SELECT o.id, o.amount FROM orders o WHERE o.customer_id = @cust_id
                );
            `;
            const stmts = SQLMindMapParser.splitBulkScript(bulkSql);
            const registry = SQLMindMapParser.processBulkScript(stmts);
            
            expect(registry.functions['fn_get_customer_sales']).toBeDefined();
            expect(registry.functions['fn_get_customer_sales'].dependencies).toContain('orders');
        });

        test('extracts accurate dependencies for procedures without leaking strings or variables', () => {
            const bulkSql = `
                CREATE PROCEDURE dbo.sp_clean_archive AS
                BEGIN
                    DECLARE @temp_tbl TABLE (id INT);
                    INSERT INTO @temp_tbl SELECT id FROM staging_orders;
                    SELECT 'Pulled FROM fake_table string';
                    DELETE FROM obsolete_records;
                END
            `;
            const stmts = SQLMindMapParser.splitBulkScript(bulkSql);
            const registry = SQLMindMapParser.processBulkScript(stmts);
            
            const proc = registry.procedures['sp_clean_archive'];
            expect(proc).toBeDefined();
            expect(proc.dependencies).toContain('staging_orders');
            expect(proc.dependencies).toContain('obsolete_records');
            expect(proc.dependencies).not.toContain('fake_table');
            expect(proc.dependencies).not.toContain('@temp_tbl');
        });
    });

    // =========================================================================
    // 8. Table Inspector Column Extraction
    // =========================================================================
    describe('extractQueryColumnsForTable', () => {
        test('extracts columns from SELECT, JOIN condition, and WHERE', () => {
            const sql = 'SELECT o.order_id, c.name FROM orders o JOIN customers c ON o.cust_id = c.id WHERE o.status = 1';
            const parsed = SQLMindMapParser.parseSQL(sql);
            
            const orderCols = SQLMindMapParser.extractQueryColumnsForTable(sql, 'orders', parsed);
            expect(orderCols.has('order_id')).toBe(true);
            expect(orderCols.has('cust_id')).toBe(true);
            expect(orderCols.has('status')).toBe(true);

            const custCols = SQLMindMapParser.extractQueryColumnsForTable(sql, 'customers', parsed);
            expect(custCols.has('name')).toBe(true);
            expect(custCols.has('id')).toBe(true);
        });
    });

    // =========================================================================
    // 9. T-SQL Dialect & Edge-Case Regression Suite
    // =========================================================================
    describe('T-SQL Dialect & Scoping Regressions', () => {
        test('recurses into derived tables, OUTER APPLY subqueries, and PIVOT sources', () => {
            const derivedSql = `
                SELECT d.id, b.name
                FROM (SELECT id, cust_id FROM orders) d
                JOIN (SELECT id, name FROM customers) b ON d.cust_id = b.id;
            `;
            const parsedDerived = SQLMindMapParser.parseSQL(derivedSql);
            expect(parsedDerived.tables.orders).toBeDefined();
            expect(parsedDerived.tables.customers).toBeDefined();
            expect(parsedDerived.joins.some(j => j.source === 'orders' && j.target === 'customers')).toBe(true);

            const applySql = `
                SELECT c.id, oa.last_order
                FROM customers c
                OUTER APPLY (
                    SELECT TOP 1 o.order_date AS last_order
                    FROM orders o
                    WHERE o.cust_id = c.id
                    ORDER BY o.order_date DESC
                ) oa;
            `;
            const parsedApply = SQLMindMapParser.parseSQL(applySql);
            expect(parsedApply.tables.orders).toBeDefined();
            expect(parsedApply.flows.some(f => f.source === 'orders' && f.target === 'main_query_output')).toBe(true);

            const pivotSql = `
                SELECT vendor_id, [250] AS emp1, [251] AS emp2
                FROM (
                    SELECT purchase_order_id, employee_id, vendor_id
                    FROM purchasing.purchase_order_header
                ) p
                PIVOT (COUNT(purchase_order_id) FOR employee_id IN ([250], [251])) AS pvt;
            `;
            const parsedPivot = SQLMindMapParser.parseSQL(pivotSql);
            expect(parsedPivot.tables.purchase_order_header).toBeDefined();
        });

        test('does not invent COMMA JOINs or fake sourceCols for scalar and EXISTS subqueries', () => {
            const sql = `
                SELECT c.id, (SELECT MAX(o.dt) FROM orders o WHERE o.cid = c.id) AS last_dt
                FROM customers c
                WHERE EXISTS (SELECT 1 FROM payments p WHERE p.cid = c.id);
            `;
            const parsed = SQLMindMapParser.parseSQL(sql);
            expect(parsed.joins.some(j => j.joinType === 'COMMA JOIN')).toBe(false);
            expect(parsed.tables.orders).toBeDefined();
            expect(parsed.tables.payments).toBeDefined();

            const lastDt = parsed.tables.main_query_output.columns.find(c => c.name === 'last_dt');
            const srcColNames = lastDt.sourceCols.map(s => s.srcCol);
            expect(srcColNames).toContain('dt');
            expect(srcColNames).not.toContain('orders');
            expect(srcColNames).not.toContain('o');
        });

        test('supports T-SQL UPDATE, DELETE, and MERGE statements', () => {
            const updSql = 'UPDATE t SET t.val = s.val FROM dbo.target_tbl t INNER JOIN dbo.source_tbl s ON t.id = s.id;';
            const parsedUpd = SQLMindMapParser.parseSQL(updSql);
            expect(parsedUpd.tables.target_tbl).toBeDefined();
            expect(parsedUpd.tables.source_tbl).toBeDefined();
            expect(parsedUpd.flows.some(f => f.source === 'source_tbl' && f.target === 'target_tbl')).toBe(true);

            const mergeSql = `
                MERGE INTO dbo.dim_customer AS tgt
                USING dbo.stg_customer AS src ON tgt.id = src.id
                WHEN MATCHED THEN UPDATE SET tgt.name = src.name;
            `;
            const parsedMerge = SQLMindMapParser.parseSQL(mergeSql);
            expect(parsedMerge.tables.dim_customer).toBeDefined();
            expect(parsedMerge.tables.stg_customer).toBeDefined();
            expect(parsedMerge.flows.some(f => f.source === 'stg_customer' && f.target === 'dim_customer')).toBe(true);
        });

        test('does not break semicolon splitting after BEGIN TRAN / BEGIN TRANSACTION', () => {
            const sql = 'BEGIN TRAN;\nCREATE TABLE t1 (id INT);\nCOMMIT TRAN;\nCREATE TABLE t2 (id INT);';
            const stmts = SQLMindMapParser.splitBulkScript(sql);
            expect(stmts.length).toBe(4);
        });

        test('parses T-SQL col_alias = expr and SELECT @var = expr without polluting sourceCols', () => {
            const sql = 'SELECT full_name = c.first_name + c.last_name, simple_eq = c.id, @total = SUM(c.spend) FROM customers c;';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const cols = parsed.tables.main_query_output.columns;

            const fnCol = cols.find(c => c.name === 'full_name');
            expect(fnCol).toBeDefined();
            expect(fnCol.sourceCols.map(s => s.srcCol)).toEqual(['first_name', 'last_name']);

            const eqCol = cols.find(c => c.name === 'simple_eq');
            expect(eqCol).toBeDefined();
            expect(eqCol.srcCol).toBe('id');
            expect(eqCol.srcTable).toBe('customers');

            const varCol = cols.find(c => c.name === 'total');
            expect(varCol).toBeDefined();
            expect(varCol.sourceCols.map(s => s.srcCol)).toEqual(['spend']);
        });

        test('preserves explicit CTE column names while retaining upstream column lineage', () => {
            const sql = 'WITH c (renamed_a, renamed_b) AS (SELECT t.a, t.b FROM base_tbl t) SELECT renamed_a, renamed_b FROM c;';
            const parsed = SQLMindMapParser.parseSQL(sql);
            const cteCols = parsed.tables.c.columns;
            expect(cteCols.map(c => c.name)).toEqual(['renamed_a', 'renamed_b']);
            expect(cteCols[0].srcCol).toBe('a');
            expect(cteCols[0].srcTable).toBe('base_tbl');
        });

        test('handles nested T-SQL block comments and comments inside string literals', () => {
            const nested = '/* outer /* inner */ SELECT * FROM ghost_table */ SELECT id FROM real_table;';
            const parsed = SQLMindMapParser.parseSQL(nested);
            expect(parsed.tables.ghost_table).toBeUndefined();
            expect(parsed.tables.real_table).toBeDefined();

            const viewWithStr = "CREATE VIEW v_test AS SELECT 'hello -- FROM fake_tbl' AS greeting, '/* not comment */' AS c2 FROM real_tbl;";
            const reg = SQLMindMapParser.processBulkScript([viewWithStr]);
            expect(reg.views.v_test).toBeDefined();
            expect(reg.views.v_test.dependencies).toEqual(['real_tbl']);
        });

        test('handles 3-part column references, bracketed ON predicates, TVF aliases, and XML .nodes()', () => {
            const threePart = 'SELECT dbo.customers.id, dbo.orders.total FROM [dbo].[customers] JOIN [dbo].[orders] ON [dbo].[customers].[id] = [dbo].[orders].[cust_id];';
            const p1 = SQLMindMapParser.parseSQL(threePart);
            expect(p1.joins[0].source).toBe('customers');
            expect(p1.joins[0].target).toBe('orders');
            expect(p1.tables.main_query_output.columns.map(c => c.name)).toEqual(['id', 'total']);
            expect(p1.tables.main_query_output.columns[0].srcTable).toBe('customers');

            const tvfAndXml = `
                SELECT p.id, c.first_name
                FROM Person.Person p
                CROSS APPLY dbo.ufnGetContactInformation(p.id) c
                CROSS APPLY p.Demographics.nodes('declare namespace ns="http://x"; /ns:IndividualSurvey') AS ref(Pref);
            `;
            const p2 = SQLMindMapParser.parseSQL(tvfAndXml);
            expect(p2.tables.nodes).toBeUndefined();
            expect(p2.tables.ufngetcontactinformation).toBeDefined();
            const fnCol = p2.tables.main_query_output.columns.find(c => c.name === 'first_name');
            expect(fnCol.srcTable).toBe('ufngetcontactinformation');
        });

        test('handles SSMS bracketed types, [Key]/[Index] columns, computed columns, and DATEPART units', () => {
            const ddl = `
                CREATE TABLE [dbo].[DimItem] (
                    [Key] [int] NOT NULL,
                    [Index] [nvarchar](100) NULL,
                    [LineTotal] AS ([Qty] * [Price]) PERSISTED
                );
            `;
            const schemas = SQLMindMapParser.parseDDL(ddl);
            expect(schemas.dimitem.columns.map(c => c.name)).toEqual(['key', 'index', 'linetotal']);
            expect(schemas.dimitem.columns.map(c => c.type)).toEqual(['INT', 'NVARCHAR(100)', 'COMPUTED']);

            const dp = SQLMindMapParser.parseSQL('SELECT DATEPART(yyyy, a.created_at) AS yr FROM tbl a;');
            expect(dp.tables.main_query_output.columns[0].sourceCols.map(s => s.srcCol)).toEqual(['created_at']);
        });

        test('isolates reused aliases across multiple CTEs', () => {
            const sql = `
                WITH c1 AS (SELECT a.col_one FROM tbl_one a),
                     c2 AS (SELECT a.col_two FROM tbl_two a)
                SELECT x.col_one, y.col_two FROM c1 x JOIN c2 y ON x.col_one = y.col_two;
            `;
            const parsed = SQLMindMapParser.parseSQL(sql);
            const t1Cols = SQLMindMapParser.extractQueryColumnsForTable(sql, 'tbl_one', parsed);
            const t2Cols = SQLMindMapParser.extractQueryColumnsForTable(sql, 'tbl_two', parsed);
            expect(Array.from(t1Cols)).toEqual(['col_one']);
            expect(Array.from(t2Cols)).toEqual(['col_two']);
        });
    });
});
