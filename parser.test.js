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
});
