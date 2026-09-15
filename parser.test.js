const SQLMindMapParser = require('./parser');

describe('SQLMindMapParser', () => {
    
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
        // Since tokenization handles the strings, the query shouldn't crash or truncate
        expect(parsed.tables['main_query_output'].columns.some(c => c.name === 'col1')).toBe(true);
        expect(parsed.tables['main_query_output'].columns.some(c => c.name === 'col2')).toBe(true);
    });

    test('processes bulk scripts with DDL, Views, and Procedures', () => {
        const bulkSql = `
CREATE TABLE users (id INT PRIMARY KEY);
CREATE VIEW user_view AS SELECT id FROM users;
CREATE PROCEDURE etl_users AS
BEGIN
    INSERT INTO users_archive (id) SELECT id FROM users;
END
        `;
        const statements = SQLMindMapParser.splitBulkScript(bulkSql);
        expect(statements.filter(s => s.trim().length > 0).length).toBeGreaterThan(2);
        
        const registry = SQLMindMapParser.processBulkScript(statements);
        
        expect(registry.tables['users']).toBeDefined();
        expect(registry.views['user_view']).toBeDefined();
        expect(registry.views['user_view'].dependencies).toContain('users');
        expect(registry.procedures['etl_users']).toBeDefined();
        expect(registry.procedures['etl_users'].dependencies).toContain('users');
    });
    test('SELECT * expands to all source columns', () => {
        const sql = 'SELECT * FROM test_table';
        const ddl = 'CREATE TABLE test_table (id INT, name VARCHAR, status VARCHAR);';
        const schemas = SQLMindMapParser.parseDDL(ddl);
        const parsed = SQLMindMapParser.parseSQL(sql, schemas);
        
        const outputCols = parsed.tables['main_query_output'].columns;
        expect(outputCols).toBeDefined();
        // Should expand to exactly 3 columns (id, name, status) instead of just "*"
        expect(outputCols.length).toBe(3);
        expect(outputCols[0].name).toBe('id');
        expect(outputCols[1].name).toBe('name');
        expect(outputCols[2].name).toBe('status');
    });

    test('Expressions extract all underlying identifiers', () => {
        const sql = 'SELECT CASE WHEN a.status > 1 THEN b.value ELSE c.value END AS result_val FROM dummy';
        const parsed = SQLMindMapParser.parseSQL(sql, {});
        
        const outputCols = parsed.tables['main_query_output'].columns;
        const resultCol = outputCols.find(c => c.name === 'result_val');
        
        expect(resultCol).toBeDefined();
        expect(resultCol.sourceCols).toBeDefined();
        // Should extract status, value, value
        expect(resultCol.sourceCols.length).toBe(3);
        expect(resultCol.sourceCols.some(s => s.tblPrefix === 'a' && s.srcCol === 'status')).toBe(true);
        expect(resultCol.sourceCols.some(s => s.tblPrefix === 'b' && s.srcCol === 'value')).toBe(true);
        expect(resultCol.sourceCols.some(s => s.tblPrefix === 'c' && s.srcCol === 'value')).toBe(true);
    });
});
