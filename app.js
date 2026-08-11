/**
 * ============================================================================
 * SQL MIND MAP ENGINE - INTERACTIVE COLUMN-TO-COLUMN LINEAGE & DRAGGABLE CANVAS
 * ============================================================================
 */

let cyInstance = null;
let currentParsedData = null;
let currentEngine = 'svg';
let diagnosticLogsHistory = [];

// Canvas Pan & Zoom & Drag State
let currentCanvasZoom = 1.0;
let currentCanvasPanX = 0;
let currentCanvasPanY = 0;

let isDraggingNode = false;
let draggedNodeKey = null;
let dragStartX = 0;
let dragStartY = 0;
let origNodeX = 0;
let origNodeY = 0;

let isPanningCanvas = false;
let panStartX = 0;
let panStartY = 0;
let origPanX = 0;
let origPanY = 0;

// Persistent coordinates across re-renders so dragged tables stay put
let persistentNodePositions = {};
let hiddenNodeKeys = new Set();
let entityCustomColors = {};
let isSpotlightEnabled = false;
let showCteJoins = true;
let showFinalJoins = true;

const LINEAGE_PALETTE = [
    '#006644', // Emerald Green
    '#004B87', // Navy Blue
    '#7C3AED', // Violet / Purple
    '#D97706', // Amber / Gold
    '#DB2777', // Pink / Magenta
    '#0D9488', // Teal / Cyan
    '#EA580C', // Orange / Rust
    '#2563EB', // Sapphire Blue
    '#4F46E5', // Indigo
    '#059669', // Mint
    '#DC2626', // Crimson Red
    '#65A30D'  // Lime Green
];

function escapeHTML(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getEntityColor(key, parsedData, index = 0) {
    if (entityCustomColors[key]) return entityCustomColors[key];
    const entity = parsedData && parsedData.tables ? parsedData.tables[key] : null;
    if (!entity) return LINEAGE_PALETTE[Math.abs(index) % LINEAGE_PALETTE.length];
    if (entity.type === 'output') return '#CC4400';
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
        hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    }
    return LINEAGE_PALETTE[hash % LINEAGE_PALETTE.length];
}

function updateHiddenNodesUI() {
    const btnReset = document.getElementById('btn-reset-hidden');
    const countSpan = document.getElementById('hidden-count');
    if (!btnReset || !countSpan) return;
    if (hiddenNodeKeys.size > 0) {
        countSpan.textContent = hiddenNodeKeys.size;
        btnReset.style.display = 'inline-flex';
    } else {
        btnReset.style.display = 'none';
    }
}

function addDiagnosticLog(level, msg, err = null) {
    const timestamp = new Date().toISOString().split('T')[1].slice(0, -1);
    const logEntry = { timestamp, level, msg, stack: err ? err.stack : null };
    diagnosticLogsHistory.push(logEntry);

    const logBox = document.getElementById('diagnostic-log');
    if (logBox) {
        const div = document.createElement('div');
        div.className = `log-line ${level}`;
        let content = `[${timestamp}] ${msg}`;
        if (err && err.stack) {
            content += `\n --> STACK TRACE:\n${err.stack}`;
        }
        div.textContent = content;
        logBox.appendChild(div);
        logBox.scrollTop = logBox.scrollHeight;
    }
}

// ============================================================================
// 1. PRESET EXAMPLES
// ============================================================================

const BOM_EXAMPLE_DDL = `CREATE TABLE weather_stations (
    station_id INT PRIMARY KEY,
    station_name VARCHAR(120) NOT NULL,
    state_code VARCHAR(10),
    latitude DECIMAL(9,6),
    longitude DECIMAL(9,6),
    elevation_m DECIMAL(7,2),
    status VARCHAR(20)
);

CREATE TABLE daily_observations (
    obs_id INT PRIMARY KEY,
    station_id INT,
    obs_date DATE NOT NULL,
    temp_max_c DECIMAL(4,1),
    temp_min_c DECIMAL(4,1),
    rainfall_mm DECIMAL(6,1),
    wind_gust_kmh INT,
    humidity_pct INT,
    FOREIGN KEY (station_id) REFERENCES weather_stations(station_id)
);

CREATE TABLE radar_telemetry (
    telemetry_id INT PRIMARY KEY,
    station_id INT,
    scan_timestamp TIMESTAMP NOT NULL,
    reflectivity_dbz DECIMAL(5,2),
    doppler_velocity DECIMAL(5,2),
    FOREIGN KEY (station_id) REFERENCES weather_stations(station_id)
);`;

const BOM_EXAMPLE_SQL = `WITH station_monthly_stats AS (
    SELECT 
        o.station_id,
        AVG(o.temp_max_c) AS avg_max_temp,
        AVG(o.temp_min_c) AS avg_min_temp,
        SUM(o.rainfall_mm) AS total_monthly_rain,
        MAX(o.wind_gust_kmh) AS max_wind_gust
    FROM daily_observations o
    WHERE o.obs_date >= '2026-06-01'
    GROUP BY o.station_id
),
severe_weather_events AS (
    SELECT 
        s.station_id,
        s.station_name,
        s.state_code,
        m.total_monthly_rain,
        m.max_wind_gust
    FROM station_monthly_stats m
    INNER JOIN weather_stations s ON m.station_id = s.station_id
    WHERE m.total_monthly_rain > 150.0 OR m.max_wind_gust > 90
),
radar_severe_correlations AS (
    SELECT 
        e.station_id,
        e.station_name,
        r.reflectivity_dbz,
        r.scan_timestamp
    FROM severe_weather_events e
    LEFT JOIN radar_telemetry r ON e.station_id = r.station_id
    WHERE r.reflectivity_dbz > 45.0
)
SELECT 
    ws.station_name,
    ws.state_code,
    sms.avg_max_temp,
    sms.total_monthly_rain,
    swe.max_wind_gust,
    rsc.reflectivity_dbz AS alert_reflectivity
FROM weather_stations ws
INNER JOIN station_monthly_stats sms ON ws.station_id = sms.station_id
LEFT JOIN severe_weather_events swe ON ws.station_id = swe.station_id
LEFT JOIN radar_severe_correlations rsc ON ws.station_id = rsc.station_id
ORDER BY sms.total_monthly_rain DESC;`;

const ECOM_EXAMPLE_DDL = `CREATE TABLE customers (
    customer_id INT PRIMARY KEY,
    first_name VARCHAR(60),
    last_name VARCHAR(60),
    email VARCHAR(150),
    account_created DATE
);

CREATE TABLE orders (
    order_id INT PRIMARY KEY,
    customer_id INT,
    order_date DATE,
    order_status VARCHAR(30),
    total_amount DECIMAL(10,2),
    FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
);

CREATE TABLE order_items (
    item_id INT PRIMARY KEY,
    order_id INT,
    product_id INT,
    quantity INT,
    unit_price DECIMAL(8,2),
    FOREIGN KEY (order_id) REFERENCES orders(order_id)
);

CREATE TABLE products (
    product_id INT PRIMARY KEY,
    product_name VARCHAR(120),
    category VARCHAR(50),
    cost_price DECIMAL(8,2)
);`;

const ECOM_EXAMPLE_SQL = `WITH customer_order_summary AS (
    SELECT 
        o.customer_id,
        COUNT(o.order_id) AS total_orders,
        SUM(o.total_amount) AS lifetime_spend
    FROM orders o
    WHERE o.order_status = 'COMPLETED'
    GROUP BY o.customer_id
),
product_margin_analysis AS (
    SELECT 
        oi.order_id,
        oi.product_id,
        p.product_name,
        p.category,
        (oi.unit_price - p.cost_price) * oi.quantity AS item_margin
    FROM order_items oi
    INNER JOIN products p ON oi.product_id = p.product_id
),
vip_customers AS (
    SELECT 
        c.customer_id,
        c.first_name,
        c.last_name,
        c.email,
        cos.total_orders,
        cos.lifetime_spend
    FROM customers c
    INNER JOIN customer_order_summary cos ON c.customer_id = cos.customer_id
    WHERE cos.lifetime_spend > 1000.00
)
SELECT 
    vc.first_name,
    vc.last_name,
    vc.lifetime_spend,
    pma.product_name,
    pma.category,
    pma.item_margin
FROM vip_customers vc
INNER JOIN orders ord ON vc.customer_id = ord.customer_id
INNER JOIN product_margin_analysis pma ON ord.order_id = pma.order_id
ORDER BY vc.lifetime_spend DESC, pma.item_margin DESC;`;

const REDUNDANCY_TEST_DDL = `CREATE TABLE customers (
    customer_id INT PRIMARY KEY,
    first_name VARCHAR(60),
    last_name VARCHAR(60),
    email VARCHAR(150),
    country VARCHAR(50),
    vip_status VARCHAR(20),
    account_created DATE
);

CREATE TABLE orders (
    order_id INT PRIMARY KEY,
    customer_id INT,
    order_date DATE,
    order_status VARCHAR(30),
    total_amount DECIMAL(10,2),
    shipping_address_id INT,
    FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
);

CREATE TABLE order_items (
    item_id INT PRIMARY KEY,
    order_id INT,
    product_id INT,
    quantity INT,
    unit_price DECIMAL(8,2),
    FOREIGN KEY (order_id) REFERENCES orders(order_id)
);

CREATE TABLE products (
    product_id INT PRIMARY KEY,
    sku_code VARCHAR(40),
    category VARCHAR(50),
    weight_kg DECIMAL(6,2),
    warehouse_shelf VARCHAR(30),
    supplier_id INT,
    restock_date DATE
);

CREATE TABLE shipment_tracking (
    tracking_id INT PRIMARY KEY,
    order_id INT,
    carrier_name VARCHAR(60),
    dispatch_date TIMESTAMP,
    delivery_status VARCHAR(40),
    FOREIGN KEY (order_id) REFERENCES orders(order_id)
);`;

const REDUNDANCY_TEST_SQL = `WITH active_us_customers AS (
    -- REDUNDANCY #1A: Duplicate base table scan with overlapping conditions
    SELECT 
        c.customer_id,
        c.first_name,
        c.last_name,
        c.email,
        c.country
    FROM customers c
    WHERE c.country = 'USA' AND c.account_created >= '2025-01-01'
),
vip_us_customers AS (
    -- REDUNDANCY #1B: Scans 'customers' directly with almost identical filtering instead of referencing active_us_customers
    SELECT 
        c.customer_id,
        c.first_name,
        c.last_name,
        c.vip_status
    FROM customers c
    WHERE c.country = 'USA' AND c.account_created >= '2025-01-01' AND c.vip_status = 'GOLD'
),
order_totals AS (
    -- REDUNDANCY #2: Redundant join to 'customers' right inside the order summary just to select customer_id again!
    SELECT 
        o.order_id,
        o.customer_id,
        c.customer_id AS duplicate_cust_id,
        SUM(o.total_amount) AS order_total
    FROM orders o
    INNER JOIN customers c ON o.customer_id = c.customer_id
    WHERE o.order_status = 'COMPLETED'
    GROUP BY o.order_id, o.customer_id, c.customer_id
),
product_inventory_check AS (
    -- REDUNDANCY #3: Ghost/Unused columns (weight_kg, warehouse_shelf, supplier_id, restock_date extracted but never referenced downstream)
    SELECT 
        oi.order_id,
        p.sku_code,
        p.category,
        p.weight_kg,
        p.warehouse_shelf,
        p.supplier_id,
        p.restock_date
    FROM order_items oi
    INNER JOIN products p ON oi.product_id = p.product_id
)
SELECT 
    auc.first_name,
    auc.last_name,
    ot.order_total,
    pic.sku_code,
    pic.category,
    st.carrier_name,
    st.delivery_status
FROM active_us_customers auc
INNER JOIN order_totals ot ON auc.customer_id = ot.customer_id
INNER JOIN vip_us_customers vuc ON auc.customer_id = vuc.customer_id
INNER JOIN product_inventory_check pic ON ot.order_id = pic.order_id
LEFT JOIN shipment_tracking st ON ot.order_id = st.order_id
-- REDUNDANCY #4: Diamond/Loop redundant join directly back to 'customers' c2 when 'auc' and 'ot' already joined it!
INNER JOIN customers c2 ON ot.customer_id = c2.customer_id
ORDER BY ot.order_total DESC;`;

// ============================================================================
// 2. ZERO-BACKTRACKING LINEAR PARSER ENGINE (`SQLMindMapParser`)
// ============================================================================

const SQLMindMapParser = {
    splitBulkScript(bulkText) {
        const statements = [];
        let currentStmt = '';
        let inString = false;
        let inComment = false;
        let inBlockComment = false;

        for (let i = 0; i < bulkText.length; i++) {
            const char = bulkText[i];
            const nextChar = bulkText[i + 1] || '';

            if (inString) {
                currentStmt += char;
                if (char === "'") inString = false;
                continue;
            }
            if (inComment) {
                currentStmt += char;
                if (char === '\n') inComment = false;
                continue;
            }
            if (inBlockComment) {
                currentStmt += char;
                if (char === '*' && nextChar === '/') {
                    currentStmt += '/';
                    i++;
                    inBlockComment = false;
                }
                continue;
            }

            if (char === "'") {
                inString = true;
                currentStmt += char;
            } else if (char === '-' && nextChar === '-') {
                inComment = true;
                currentStmt += char;
            } else if (char === '/' && nextChar === '*') {
                inBlockComment = true;
                currentStmt += char;
            } else if (char === ';') {
                if (currentStmt.trim()) statements.push(currentStmt.trim());
                currentStmt = '';
            } else {
                currentStmt += char;
                if (currentStmt.endsWith('\nGO\n') || currentStmt.endsWith('\nGO\r\n')) {
                    const stmt = currentStmt.substring(0, currentStmt.lastIndexOf('GO')).trim();
                    if (stmt) statements.push(stmt);
                    currentStmt = '';
                }
            }
        }
        if (currentStmt.trim()) statements.push(currentStmt.trim());
        return statements;
    },

    processBulkScript(statements) {
        const globalRegistry = {
            tables: {},
            views: {},
            procedures: {},
            functions: {},
            flows: [],
            aliasMap: {}
        };
        
        let ddlTextAcc = '';
        const nonDDLStatements = [];

        // Pass 1: Extract pure DDL (tables) and parse schemas, separate out logic (views/procs)
        statements.forEach(stmt => {
            if (/^\s*CREATE\s+TABLE/i.test(stmt)) {
                ddlTextAcc += stmt + ';\n';
            } else {
                nonDDLStatements.push(stmt);
            }
        });

        globalRegistry.tables = this.parseDDL(ddlTextAcc);

        // Pass 2: Parse Views, Procedures, Data Flows
        nonDDLStatements.forEach(stmt => {
            if (/^\s*CREATE\s+VIEW/i.test(stmt)) {
                const viewMatch = stmt.match(/CREATE\s+VIEW\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s+AS\s+([\s\S]+)/i);
                if (viewMatch) {
                    const viewName = viewMatch[1].toLowerCase();
                    const viewQuery = viewMatch[2];
                    
                    // Treat view as a query
                    const parsedView = this.parseSQL(viewQuery, globalRegistry.tables);

                    globalRegistry.views[viewName] = {
                        name: viewName,
                        type: 'view',
                        sql: viewQuery,
                        dependencies: [],
                        parsedData: parsedView
                    };
                    
                    // Merge parsedView dependencies into globalRegistry
                    Object.keys(parsedView.tables).forEach(t => {
                        if (t !== 'main_query_output') {
                            if (!globalRegistry.views[viewName].dependencies.includes(t)) {
                                globalRegistry.views[viewName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: viewName, flowType: 'View Dependency' });
                        }
                    });
                }
            } else if (/^\s*CREATE\s+PROCEDURE/i.test(stmt) || /^\s*CREATE\s+PROC/i.test(stmt)) {
                const procMatch = stmt.match(/CREATE\s+PROC(?:EDURE)?\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
                if (procMatch) {
                    const procName = procMatch[1].toLowerCase();
                    const body = procMatch[2];
                    
                    // Try to parse the proc body as a giant query to map its internal flow
                    // We wrap it in a dummy CTE block or just run parseSQL directly
                    const parsedProc = this.parseSQL(body, globalRegistry.tables);

                    globalRegistry.procedures[procName] = {
                        name: procName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedProc
                    };
                    
                    const deps = new Set();
                    const fromRegex = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/gi;
                    let match;
                    while ((match = fromRegex.exec(body)) !== null) {
                        const dep = match[1].toLowerCase();
                        if (!['select', 'insert', 'update', 'delete', 'where', 'set', 'values'].includes(dep)) {
                            deps.add(dep);
                        }
                    }
                    deps.forEach(dep => {
                        globalRegistry.procedures[procName].dependencies.push(dep);
                        globalRegistry.flows.push({ source: dep, target: procName, flowType: 'Procedure Dependency' });
                    });
                }
            } else if (/^\s*INSERT\s+INTO/i.test(stmt)) {
                // Support ETL script mappings
                const insertMatch = stmt.match(/INSERT\s+INTO\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s*\([^)]+\))?\s+(SELECT\s+[\s\S]+)/i);
                if (insertMatch) {
                    const targetTable = insertMatch[1].toLowerCase();
                    const insertQuery = insertMatch[2];
                    
                    const parsedInsert = this.parseSQL(insertQuery, globalRegistry.tables);
                    const etlName = `etl_load_${targetTable}`;
                    
                    globalRegistry.procedures[etlName] = {
                        name: etlName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedInsert
                    };
                    
                    Object.keys(parsedInsert.tables).forEach(t => {
                        if (t !== 'main_query_output') {
                            globalRegistry.procedures[etlName].dependencies.push(t);
                            globalRegistry.flows.push({ source: t, target: targetTable, flowType: 'ETL Data Flow' });
                        }
                    });
                }
            }
        });

        return globalRegistry;
    },

    parseDDL(ddlText) {
        const schemas = {};
        if (!ddlText || !ddlText.trim()) return schemas;

        const startT = performance.now();
        
        // Extract table-level comments before they are stripped
        const tableComments = {};
        const commentRegex = /(?:(?:--.*$|\/\*[\s\S]*?\*\/)\s*)+CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/gim;
        let cMatch;
        while ((cMatch = commentRegex.exec(ddlText)) !== null) {
            const tbl = cMatch[1].replace(/[`"\[\]]/g, '').toLowerCase();
            const fullMatch = cMatch[0];
            const commentsOnly = fullMatch.substring(0, fullMatch.indexOf('CREATE')).trim();
            if (commentsOnly) {
                // Clean up comment syntax
                let cleanComment = commentsOnly
                    .replace(/^--\s*/gm, '')
                    .replace(/^\/\*([\s\S]*?)\*\/$/g, '$1')
                    .replace(/^[ \t]*\*[ \t]*/gm, '') // Clean asterisks from block comments
                    .trim();
                tableComments[tbl] = cleanComment;
            }
        }

        const cleanedDDL = ddlText.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        
        const tableHeaderRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\(/gi;
        let headerMatch;

        while ((headerMatch = tableHeaderRegex.exec(cleanedDDL)) !== null) {
            const tableName = headerMatch[1].replace(/[`"\[\]]/g, '').toLowerCase();
            let bodyStart = tableHeaderRegex.lastIndex;
            let parenDepth = 1;
            let bodyEnd = -1;

            for (let i = bodyStart; i < cleanedDDL.length; i++) {
                if (cleanedDDL[i] === '(') parenDepth++;
                else if (cleanedDDL[i] === ')') parenDepth--;
                if (parenDepth === 0) {
                    bodyEnd = i;
                    break;
                }
            }

            if (bodyEnd !== -1) {
                const body = cleanedDDL.substring(bodyStart, bodyEnd);
                const columns = [];
                const lines = [];
                let current = '';
                let innerDepth = 0;

                for (let i = 0; i < body.length; i++) {
                    const char = body[i];
                    if (char === '(') innerDepth++;
                    else if (char === ')') innerDepth--;
                    if (char === ',' && innerDepth === 0) {
                        lines.push(current.trim());
                        current = '';
                    } else {
                        current += char;
                    }
                }
                if (current.trim()) lines.push(current.trim());

                for (const line of lines) {
                    if (!line) continue;
                    if (/^PRIMARY\s+KEY/i.test(line)) {
                        const pkMatch = line.match(/\(([^)]+)\)/);
                        if (pkMatch) {
                            const pkCols = pkMatch[1].split(',').map(s => s.replace(/[`"\[\]]/g, '').trim().toLowerCase());
                            columns.forEach(col => { if (pkCols.includes(col.name)) col.isPK = true; });
                        }
                        continue;
                    }
                    if (/FOREIGN\s+KEY/i.test(line) && /REFERENCES/i.test(line)) {
                        const fkMatch = line.match(/FOREIGN\s+KEY\s*(?:\([^\)]*\))?\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)\s*REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)/i);
                        if (fkMatch) {
                            const fkColName = fkMatch[1].replace(/[`"\[\]]/g, '').toLowerCase();
                            const targetTable = fkMatch[2].replace(/[`"\[\]]/g, '').toLowerCase();
                            const targetCol = fkMatch[3].replace(/[`"\[\]]/g, '').toLowerCase();
                            columns.forEach(col => {
                                if (col.name === fkColName) {
                                    col.isFK = true;
                                    col.references = `${targetTable}(${targetCol})`;
                                }
                            });
                        }
                        continue;
                    }
                    if (/^(?:CONSTRAINT|INDEX|KEY|UNIQUE|CHECK|PERIOD|WITH|ON)\b/i.test(line)) continue;

                    const parts = line.split(/\s+/);
                    if (parts.length >= 2) {
                        const colName = parts[0].replace(/[`"\[\]]/g, '').toLowerCase();
                        if (!colName || ['constraint', 'primary', 'foreign', 'unique', 'check', 'index', 'key'].includes(colName)) continue;

                        const dataType = parts[1].replace(/[`"\[\]]/g, '').toUpperCase();
                        const isPK = /PRIMARY\s+KEY/i.test(line);
                        const isFK = /REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/i.test(line);
                        let references = null;
                        if (isFK) {
                            const refMatch = line.match(/REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)/i);
                            if (refMatch) references = `${refMatch[1].replace(/[`"\[\]]/g, '').toLowerCase()}(${refMatch[2].replace(/[`"\[\]]/g, '').trim().toLowerCase()})`;
                        }

                        columns.push({
                            name: colName,
                            type: dataType,
                            isPK: isPK,
                            isFK: isFK,
                            references: references
                        });
                    }
                }

                schemas[tableName] = { 
                    name: tableName, 
                    description: tableComments[tableName] || null,
                    columns: columns,
                    rawDDL: ddlText.substring(bodyStart - headerMatch[0].length, bodyEnd + 1)
                };
                tableHeaderRegex.lastIndex = bodyEnd + 1;
            }
        }

        const elapsed = (performance.now() - startT).toFixed(2);
        addDiagnosticLog('info', `DDL parsed in ${elapsed}ms: identified ${Object.keys(schemas).length} source schemas.`);
        return schemas;
    },

    parseSQL(sqlText, ddlSchemas = {}) {
        const startT = performance.now();
        const result = {
            tables: {},
            ctes: {},
            joins: [],
            flows: [],
            aliasMap: {},
            diagnosticLogs: []
        };

        if (!sqlText || !sqlText.trim()) return result;

        const cleanedSQL = sqlText.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        let mainQueryText = cleanedSQL;
        const withMatch = cleanedSQL.match(/^\s*WITH\s+(?:RECURSIVE\s+)?/i);

        if (withMatch) {
            let cursor = withMatch[0].length;
            while (cursor < cleanedSQL.length) {
                const nextPart = cleanedSQL.substring(cursor);
                const cteHeaderMatch = nextPart.match(/^\s*([a-zA-Z0-9_]+)\s+AS\s*\(/i);
                if (!cteHeaderMatch) break;

                const cteName = cteHeaderMatch[1].toLowerCase();
                let parenStart = cursor + cteHeaderMatch[0].length - 1;
                let parenDepth = 0;
                let parenEnd = -1;

                for (let i = parenStart; i < cleanedSQL.length; i++) {
                    if (cleanedSQL[i] === '(') parenDepth++;
                    else if (cleanedSQL[i] === ')') parenDepth--;
                    if (parenDepth === 0) {
                        parenEnd = i;
                        break;
                    }
                }

                if (parenEnd !== -1) {
                    const cteQuery = cleanedSQL.substring(parenStart + 1, parenEnd).trim();
                    result.ctes[cteName] = {
                        name: cteName,
                        sql: cteQuery,
                        columns: [],
                        dependencies: []
                    };
                    result.tables[cteName] = {
                        name: cteName,
                        type: 'cte',
                        columns: [],
                        sql: cteQuery
                    };
                    addDiagnosticLog('info', `Detected CTE block: "${cteName}"`);

                    cursor = parenEnd + 1;
                    while (cursor < cleanedSQL.length && /\s/.test(cleanedSQL[cursor])) cursor++;
                    if (cleanedSQL[cursor] === ',') {
                        cursor++;
                    } else {
                        mainQueryText = cleanedSQL.substring(cursor).trim();
                        break;
                    }
                } else {
                    break;
                }
            }
        }

        result.tables['main_query_output'] = {
            name: 'Final Query Result',
            type: 'output',
            columns: [],
            sql: mainQueryText
        };

        // Extract selected column hints for CTEs and Output node to allow exact column-to-column arrows!
        // Handles UNION / UNION ALL / INTERSECT / EXCEPT by splitting into arms and merging.
        const extractSelectColumns = (queryStr) => {
            // Split the query into UNION / UNION ALL / INTERSECT / EXCEPT arms
            const splitUnionArms = (sql) => {
                const arms = [];
                let depth = 0, current = '', i = 0;
                while (i < sql.length) {
                    const ch = sql[i];
                    if (ch === '(') { depth++; current += ch; i++; continue; }
                    if (ch === ')') { depth--; current += ch; i++; continue; }
                    if (depth === 0) {
                        const remaining = sql.substring(i);
                        const setOpMatch = remaining.match(/^\s*\b(UNION\s+ALL|UNION|INTERSECT|EXCEPT)\b\s*/i);
                        if (setOpMatch) {
                            arms.push(current.trim());
                            current = '';
                            i += setOpMatch[0].length;
                            continue;
                        }
                    }
                    current += ch;
                    i++;
                }
                if (current.trim()) arms.push(current.trim());
                return arms.length > 0 ? arms : [sql];
            };

            const extractFromOneSelect = (selectStr) => {
                const cols = [];
                const selectMatch = selectStr.match(/^\s*SELECT\s+(?:DISTINCT\s+|TOP\s+\d+\s+)?/i);
                if (!selectMatch) return cols;
                
                // Find FROM at depth 0 to delimit the column list
                let afterSelect = selectStr.substring(selectMatch[0].length);
                let fromIdx = -1, depth = 0;
                for (let j = 0; j < afterSelect.length; j++) {
                    if (afterSelect[j] === '(') depth++;
                    else if (afterSelect[j] === ')') depth--;
                    if (depth === 0 && /\bFROM\b/i.test(afterSelect.substring(j, j + 5))) {
                        fromIdx = j;
                        break;
                    }
                }
                const colList = fromIdx !== -1 ? afterSelect.substring(0, fromIdx) : afterSelect;

                const rawItems = [];
                let curr = '', d = 0;
                for (let j = 0; j < colList.length; j++) {
                    const ch = colList[j];
                    if (ch === '(') d++;
                    else if (ch === ')') d--;
                    if (ch === ',' && d === 0) {
                        rawItems.push(curr.trim());
                        curr = '';
                    } else {
                        curr += ch;
                    }
                }
                if (curr.trim()) rawItems.push(curr.trim());

                rawItems.forEach(item => {
                    if (!item || item.startsWith('--')) return;
                    const asMatch = item.match(/^(?:([a-zA-Z0-9_]+)\.)?([a-zA-Z0-9_]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?$/i);
                    if (asMatch) {
                        const tblPrefix = asMatch[1] ? asMatch[1].toLowerCase() : null;
                        const srcCol = asMatch[2].toLowerCase();
                        const outCol = asMatch[3] ? asMatch[3].toLowerCase() : srcCol;
                        cols.push({ name: outCol, type: 'COL', tblPrefix: tblPrefix, srcCol: srcCol });
                    } else {
                        const exprAs = item.match(/\bAS\s+([a-zA-Z0-9_]+)$/i) || item.match(/[\.\s]([a-zA-Z0-9_]+)$/);
                        const outCol = exprAs ? exprAs[1].toLowerCase() : 'expr_' + cols.length;
                        const innerCol = item.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
                        let tblPrefix = null, srcCol = null;
                        if (innerCol) {
                            tblPrefix = innerCol[1].toLowerCase();
                            srcCol = innerCol[2].toLowerCase();
                        }
                        cols.push({ name: outCol, type: 'EXPR', tblPrefix: tblPrefix, srcCol: srcCol });
                    }
                });
                return cols;
            };

            const arms = splitUnionArms(queryStr);
            if (arms.length <= 1) {
                return extractFromOneSelect(queryStr);
            }

            // First arm defines output column names; subsequent arms merge srcTables
            const primaryCols = extractFromOneSelect(arms[0]);
            for (let a = 1; a < arms.length; a++) {
                const armCols = extractFromOneSelect(arms[a]);
                for (let c = 0; c < primaryCols.length && c < armCols.length; c++) {
                    const pc = primaryCols[c];
                    const ac = armCols[c];
                    // Merge additional tblPrefix/srcCol references from other arms
                    if (!pc.unionSources) {
                        pc.unionSources = [];
                        if (pc.tblPrefix || pc.srcCol) {
                            pc.unionSources.push({ tblPrefix: pc.tblPrefix, srcCol: pc.srcCol });
                        }
                    }
                    if (ac.tblPrefix || ac.srcCol) {
                        pc.unionSources.push({ tblPrefix: ac.tblPrefix, srcCol: ac.srcCol });
                    }
                }
            }
            return primaryCols;
        };

        for (const cteName of Object.keys(result.ctes)) {
            result.tables[cteName].columns = extractSelectColumns(result.ctes[cteName].sql);
        }
        result.tables['main_query_output'].columns = extractSelectColumns(mainQueryText);

        const findSchema = (tblName) => {
            if (!tblName || !ddlSchemas) return null;
            const clean = tblName.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
            for (const key of Object.keys(ddlSchemas)) {
                const cleanKey = key.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                if (cleanKey === clean) return ddlSchemas[key];
            }
            return null;
        };

        const parseBlock = (sqlBlock, blockOwnerName, isCTE = false) => {
            if (!sqlBlock) return;
            
            const fromRegex = /\bFROM\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?/gi;
            let fromMatch;
            while ((fromMatch = fromRegex.exec(sqlBlock)) !== null) {
                let tableName = fromMatch[1].replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                let alias = fromMatch[2] ? fromMatch[2].replace(/[`"\[\]]/g, '').toLowerCase() : tableName;
                
                if (!['select', 'where', 'group', 'order', 'inner', 'left', 'right', 'outer', 'join', 'union', 'all', 'intersect', 'except'].includes(tableName)) {
                    const isUpstreamCTE = !!result.ctes[tableName];
                    if (!isUpstreamCTE && !result.tables[tableName]) {
                        const schemaInfo = findSchema(tableName);
                        result.tables[tableName] = {
                            name: tableName,
                            type: 'table',
                            columns: schemaInfo ? schemaInfo.columns : [],
                            hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                            rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                        };
                        addDiagnosticLog('info', `Detected Source Table: "${tableName}"`);
                    }

                    result.aliasMap[alias] = tableName;
                    result.aliasMap[tableName] = tableName;

                    if (isCTE && result.ctes[blockOwnerName]) {
                        if (!result.ctes[blockOwnerName].dependencies.includes(tableName)) {
                            result.ctes[blockOwnerName].dependencies.push(tableName);
                        }
                        if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName)) {
                            result.flows.push({ source: tableName, target: blockOwnerName, flowType: 'Data Flow' });
                        }
                    } else if (!isCTE) {
                        if (!result.flows.some(f => f.source === tableName && f.target === 'main_query_output')) {
                            result.flows.push({ source: tableName, target: 'main_query_output', flowType: 'Query Flow' });
                        }
                    }
                }
            }

            const joinRegex = /\b(?:(INNER|LEFT|RIGHT|FULL|CROSS)\s+)?JOIN\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?(?:\s+ON\s+([^;\n]+))?/gi;
            let jMatch;
            while ((jMatch = joinRegex.exec(sqlBlock)) !== null) {
                let joinType = jMatch[1] ? `${jMatch[1].toUpperCase()} JOIN` : 'INNER JOIN';
                let tableName = jMatch[2].replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                let alias = jMatch[3] ? jMatch[3].replace(/[`"\[\]]/g, '').toLowerCase() : tableName;
                
                let rawCondition = jMatch[4] || '';
                const clauseIdx = rawCondition.search(/\b(?:WHERE|GROUP|ORDER|LIMIT|HAVING|UNION|INTERSECT|EXCEPT|INNER|LEFT|RIGHT|FULL|CROSS|JOIN)\b/i);
                if (clauseIdx !== -1) {
                    rawCondition = rawCondition.substring(0, clauseIdx);
                }
                let condition = rawCondition.trim() || 'Cross / Natural Join';

                const isUpstreamCTE = !!result.ctes[tableName];
                if (!isUpstreamCTE && !result.tables[tableName]) {
                    const schemaInfo = findSchema(tableName);
                    result.tables[tableName] = {
                        name: tableName,
                        type: 'table',
                        columns: schemaInfo ? schemaInfo.columns : [],
                        hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                        rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                    };
                    addDiagnosticLog('info', `Detected Table via join: "${tableName}"`);
                }

                result.aliasMap[alias] = tableName;
                result.aliasMap[tableName] = tableName;

                let leftTable = fromMatch ? fromMatch[1].split('.').pop().toLowerCase() : blockOwnerName;
                if (condition && condition !== 'Cross / Natural Join') {
                    const condParts = condition.match(/([a-zA-Z0-9_]+)\.[a-zA-Z0-9_]+\s*=\s*([a-zA-Z0-9_]+)\.[a-zA-Z0-9_]+/);
                    if (condParts) {
                        let alias1 = condParts[1].toLowerCase();
                        let alias2 = condParts[2].toLowerCase();
                        let t1 = result.aliasMap[alias1] || alias1;
                        let t2 = result.aliasMap[alias2] || alias2;
                        if (t1 === tableName) leftTable = t2;
                        else if (t2 === tableName) leftTable = t1;
                    }
                }

                const joinKey = `${leftTable}->${tableName}:${joinType}`;
                if (!result.joins.some(j => j.source === leftTable && j.target === tableName && j.joinType === joinType && j.blockOwner === blockOwnerName)) {
                    result.joins.push({
                        source: leftTable,
                        target: tableName,
                        joinType: joinType,
                        condition: condition,
                        blockOwner: blockOwnerName
                    });
                }

                if (isCTE && result.ctes[blockOwnerName]) {
                    if (!result.ctes[blockOwnerName].dependencies.includes(tableName)) {
                        result.ctes[blockOwnerName].dependencies.push(tableName);
                    }
                    if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName && f.flowType === 'Join Flow')) {
                        result.flows.push({ source: tableName, target: blockOwnerName, flowType: 'Join Flow' });
                    }
                } else if (!isCTE) {
                    if (!result.flows.some(f => f.source === tableName && f.target === 'main_query_output' && f.flowType === 'Join Flow')) {
                        result.flows.push({ source: tableName, target: 'main_query_output', flowType: 'Join Flow' });
                    }
                }
            }
        };

        for (const cteName of Object.keys(result.ctes)) {
            parseBlock(result.ctes[cteName].sql, cteName, true);
        }
        parseBlock(mainQueryText, 'main_query_output', false);

        // Link target columns to their specific source tables (`srcTable`) for precise lineage arrows
        const linkColumnsForEntity = (entityKey) => {
            const entity = result.tables[entityKey];
            if (!entity || !entity.columns) return;
            const upstreamTables = result.flows.filter(f => f.target === entityKey).map(f => f.source);
            entity.columns.forEach(col => {
                col.srcTables = [];

                // If this column has unionSources (from UNION arms), resolve all of them
                if (col.unionSources && col.unionSources.length > 0) {
                    col.unionSources.forEach(us => {
                        if (us.tblPrefix && result.aliasMap[us.tblPrefix]) {
                            const mapped = result.aliasMap[us.tblPrefix];
                            if (!col.srcTable) col.srcTable = mapped;
                            if (!col.srcTables.includes(mapped)) col.srcTables.push(mapped);
                        } else if (us.srcCol) {
                            for (const upKey of upstreamTables) {
                                const upTbl = result.tables[upKey];
                                if (upTbl && upTbl.columns && upTbl.columns.some(c => c.name.toLowerCase() === us.srcCol)) {
                                    if (!col.srcTable) col.srcTable = upKey;
                                    if (!col.srcTables.includes(upKey)) col.srcTables.push(upKey);
                                }
                            }
                        }
                    });
                } else if (col.tblPrefix && result.aliasMap[col.tblPrefix]) {
                    const mapped = result.aliasMap[col.tblPrefix];
                    col.srcTable = mapped;
                    col.srcTables.push(mapped);
                } else if (col.srcCol) {
                    for (const upKey of upstreamTables) {
                        const upTbl = result.tables[upKey];
                        if (upTbl && upTbl.columns && upTbl.columns.some(c => c.name.toLowerCase() === col.srcCol)) {
                            if (!col.srcTable) col.srcTable = upKey;
                            if (!col.srcTables.includes(upKey)) col.srcTables.push(upKey);
                        }
                    }
                }

                if (col.srcTables.length === 0 && upstreamTables.length === 1) {
                    col.srcTable = upstreamTables[0];
                    col.srcTables.push(upstreamTables[0]);
                }
            });
        };

        for (const cteName of Object.keys(result.ctes)) {
            linkColumnsForEntity(cteName);
        }
        linkColumnsForEntity('main_query_output');

        // Ensure hasDDL and rawDDL accurately reflect DDL definitions across all source tables
        Object.keys(result.tables).forEach((key) => {
            const entity = result.tables[key];
            if (entity.type === 'table') {
                const schemaInfo = ddlSchemas[entity.name] || ddlSchemas[entity.name.toLowerCase()];
                entity.hasDDL = !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0);
                entity.rawDDL = schemaInfo ? schemaInfo.rawDDL : null;
            }
        });

        const elapsed = (performance.now() - startT).toFixed(2);
        addDiagnosticLog('success', `SQL analysis completed in ${elapsed}ms: ${Object.keys(result.tables).length} entities, ${result.joins.length} joins.`);
        return result;
    },

    extractQueryColumnsForTable(sqlText, tableName, parsedData) {
        const requiredCols = new Set();
        if (!tableName || !parsedData || !parsedData.tables) return requiredCols;

        const targetTable = tableName.toLowerCase();

        // 1. Check all downstream entities' columns (CTEs and final output)
        Object.values(parsedData.tables).forEach(entity => {
            if (!entity.columns) return;
            entity.columns.forEach(col => {
                // Direct source match
                if (col.srcTable === targetTable && col.srcCol) {
                    requiredCols.add(col.srcCol.toLowerCase());
                }
                // Multiple source match (e.g. coalesced)
                if (col.srcTables && col.srcTables.includes(targetTable) && col.srcCol) {
                    requiredCols.add(col.srcCol.toLowerCase());
                }
                // Union arms sources
                if (col.unionSources) {
                    col.unionSources.forEach(us => {
                        const mapped = us.tblPrefix ? (parsedData.aliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase()) : null;
                        if (mapped === targetTable && us.srcCol) {
                            requiredCols.add(us.srcCol.toLowerCase());
                        }
                    });
                }
            });
        });

        // 2. Check join conditions where this table is involved
        if (parsedData.joins) {
            parsedData.joins.forEach(j => {
                if (j.condition && j.condition !== 'Cross / Natural Join') {
                    // Match multiple equality conditions if any
                    const condMatch = j.condition.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/g);
                    if (condMatch) {
                        condMatch.forEach(part => {
                            const m = part.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
                            if (m) {
                                const a1 = m[1].toLowerCase(), c1 = m[2].toLowerCase();
                                const a2 = m[3].toLowerCase(), c2 = m[4].toLowerCase();
                                const t1 = parsedData.aliasMap[a1] || a1;
                                const t2 = parsedData.aliasMap[a2] || a2;
                                if (t1 === targetTable) requiredCols.add(c1);
                                if (t2 === targetTable) requiredCols.add(c2);
                            }
                        });
                    }
                }
            });
        }

        return requiredCols;
    }
};

// ============================================================================
// 2B. TABLE SOURCES REPORT GENERATOR
// ============================================================================

function generateTableSourcesReport(parsedData, sqlText) {
    if (!parsedData || !parsedData.tables) return { tables: [], summary: {} };

    const baseTables = [];

    Object.entries(parsedData.tables).forEach(([key, entity]) => {
        if (entity.type !== 'table') return;

        // Columns used from this table across the query
        const usedColumns = SQLMindMapParser.extractQueryColumnsForTable(sqlText, key, parsedData);

        // DDL-defined columns (if CREATE TABLE was provided)
        const ddlColumns = (entity.columns || []).map(c => ({
            name: c.name,
            type: c.type,
            isPK: c.isPK || false,
            isFK: c.isFK || false,
            references: c.references || null,
            isUsed: usedColumns.has(c.name.toLowerCase())
        }));

        // Unused DDL columns (defined in schema but never referenced)
        const unusedDDLColumns = ddlColumns.filter(c => !c.isUsed).map(c => c.name);

        // Join relationships this table participates in
        const joins = parsedData.joins
            .filter(j => j.source === key || j.target === key)
            .map(j => ({
                joinType: j.joinType,
                partner: j.source === key ? j.target : j.source,
                condition: j.condition,
                blockOwner: j.blockOwner
            }));

        // Downstream consumers — which CTEs or output reference this table
        const consumers = parsedData.flows
            .filter(f => f.source === key)
            .map(f => ({
                name: f.target,
                type: parsedData.tables[f.target] ? parsedData.tables[f.target].type : 'unknown',
                flowType: f.flowType
            }));

        // Aliases used for this table
        const aliases = Object.entries(parsedData.aliasMap)
            .filter(([alias, tbl]) => tbl === key && alias !== key)
            .map(([alias]) => alias);

        baseTables.push({
            name: key,
            hasDDL: entity.hasDDL || false,
            totalDDLColumns: ddlColumns.length,
            usedColumns: Array.from(usedColumns),
            unusedDDLColumns: unusedDDLColumns,
            ddlColumns: ddlColumns,
            joins: joins,
            consumers: consumers,
            aliases: aliases
        });
    });

    // Sort alphabetically
    baseTables.sort((a, b) => a.name.localeCompare(b.name));

    const summary = {
        totalBaseTables: baseTables.length,
        totalWithDDL: baseTables.filter(t => t.hasDDL).length,
        totalWithoutDDL: baseTables.filter(t => !t.hasDDL).length,
        totalColumnsUsed: baseTables.reduce((sum, t) => sum + t.usedColumns.length, 0),
        totalJoins: parsedData.joins.length,
        totalCTEs: Object.values(parsedData.tables).filter(t => t.type === 'cte').length
    };

    return { tables: baseTables, summary: summary };
}

function renderTableSourcesReportHTML(report) {
    if (!report || !report.tables || report.tables.length === 0) {
        return `<div style="padding: 40px; text-align: center; color: #64748B;">
            <p style="font-size: 14px; font-weight: bold;">No base tables found</p>
            <p>Run the parser on a query containing FROM or JOIN clauses to see table sources.</p>
        </div>`;
    }

    const s = report.summary;
    let html = `
        <div class="tsr-summary-bar">
            <div class="tsr-summary-card">
                <span class="tsr-val">${s.totalBaseTables}</span>
                <span class="tsr-lbl">Base Tables</span>
            </div>
            <div class="tsr-summary-card">
                <span class="tsr-val">${s.totalWithDDL}</span>
                <span class="tsr-lbl">With DDL</span>
            </div>
            <div class="tsr-summary-card">
                <span class="tsr-val">${s.totalColumnsUsed}</span>
                <span class="tsr-lbl">Columns Used</span>
            </div>
            <div class="tsr-summary-card">
                <span class="tsr-val">${s.totalJoins}</span>
                <span class="tsr-lbl">Total Joins</span>
            </div>
            <div class="tsr-summary-card">
                <span class="tsr-val">${s.totalCTEs}</span>
                <span class="tsr-lbl">CTE Blocks</span>
            </div>
        </div>
    `;

    report.tables.forEach(tbl => {
        const ddlBadge = tbl.hasDDL
            ? '<span class="tsr-badge tsr-badge-ddl-yes">DDL ✔</span>'
            : '<span class="tsr-badge tsr-badge-ddl-no">No DDL</span>';

        const aliasText = tbl.aliases.length > 0
            ? ` <span style="font-size: 11px; color: #64748B; font-weight: normal;">(aliases: ${escapeHTML(tbl.aliases.join(', '))})</span>`
            : '';

        html += `<div class="tsr-table-section">`;
        html += `<div class="tsr-table-header">
            <span class="tsr-table-name">${escapeHTML(tbl.name.toUpperCase())}</span>
            <span class="tsr-badge tsr-badge-table">BASE TABLE</span>
            ${ddlBadge}
            ${aliasText}
        </div>`;

        html += `<div class="tsr-detail-grid">`;

        // Columns Used box
        html += `<div class="tsr-detail-box">`;
        html += `<div class="tsr-detail-box-title">Columns Referenced in Query (${tbl.usedColumns.length})</div>`;
        if (tbl.usedColumns.length > 0) {
            html += `<ul class="tsr-col-list">`;
            tbl.usedColumns.forEach(col => {
                const ddlCol = tbl.ddlColumns.find(d => d.name === col);
                const typeStr = ddlCol ? ` <span style="color: #6D28D9;">[${escapeHTML(ddlCol.type)}]</span>` : '';
                const keyStr = ddlCol && ddlCol.isPK ? ' <span style="color: #DC2626; font-weight: bold;">PK</span>' : (ddlCol && ddlCol.isFK ? ' <span style="color: #2563EB; font-weight: bold;">FK</span>' : '');
                html += `<li>${escapeHTML(col)}${typeStr}${keyStr}</li>`;
            });
            html += `</ul>`;
        } else {
            html += `<span class="tsr-no-data">No specific columns traced (may use SELECT *)</span>`;
        }
        html += `</div>`;

        // Unused DDL Columns box
        html += `<div class="tsr-detail-box">`;
        html += `<div class="tsr-detail-box-title">Unused DDL Columns (${tbl.unusedDDLColumns.length})</div>`;
        if (tbl.hasDDL && tbl.unusedDDLColumns.length > 0) {
            html += `<ul class="tsr-col-list">`;
            tbl.unusedDDLColumns.forEach(col => {
                const ddlCol = tbl.ddlColumns.find(d => d.name === col);
                const typeStr = ddlCol ? ` <span style="color: #94A3B8;">[${escapeHTML(ddlCol.type)}]</span>` : '';
                html += `<li style="color: #94A3B8;">${escapeHTML(col)}${typeStr}</li>`;
            });
            html += `</ul>`;
        } else if (tbl.hasDDL) {
            html += `<span class="tsr-no-data">All DDL columns are referenced ✔</span>`;
        } else {
            html += `<span class="tsr-no-data">Attach DDL to compare</span>`;
        }
        html += `</div>`;

        // Joins box
        html += `<div class="tsr-detail-box">`;
        html += `<div class="tsr-detail-box-title">Join Relationships (${tbl.joins.length})</div>`;
        if (tbl.joins.length > 0) {
            tbl.joins.forEach(j => {
                const blockLabel = j.blockOwner === 'main_query_output' ? 'Final Query' : j.blockOwner;
                html += `<div class="tsr-join-item">
                    <span class="tsr-join-type">${escapeHTML(j.joinType)}</span> with <span class="tsr-join-partner">${escapeHTML(j.partner)}</span>
                    <div style="font-size: 11px; color: #94A3B8; margin-top: 2px;">in <span style="font-weight: bold;">${escapeHTML(blockLabel)}</span> &rarr; <span style="font-family: Consolas, monospace;">${escapeHTML(j.condition)}</span></div>
                </div>`;
            });
        } else {
            html += `<span class="tsr-no-data">No joins (FROM source only)</span>`;
        }
        html += `</div>`;

        // Downstream Consumers box
        html += `<div class="tsr-detail-box">`;
        html += `<div class="tsr-detail-box-title">Downstream Consumers (${tbl.consumers.length})</div>`;
        if (tbl.consumers.length > 0) {
            tbl.consumers.forEach(c => {
                const typeLabel = c.type === 'cte' ? 'CTE' : (c.type === 'output' ? 'OUTPUT' : 'TABLE');
                const displayName = c.name === 'main_query_output' ? 'Final Query Output' : c.name;
                html += `<span class="tsr-consumer-tag">${escapeHTML(typeLabel)}: ${escapeHTML(displayName)}</span>`;
            });
        } else {
            html += `<span class="tsr-no-data">No downstream consumers detected</span>`;
        }
        html += `</div>`;

        html += `</div>`; // close tsr-detail-grid
        html += `</div>`; // close tsr-table-section
    });

    return html;
}

function generateTableSourcesPlainText(report) {
    if (!report || !report.tables || report.tables.length === 0) return 'No base tables found.';

    const s = report.summary;
    let text = `TABLE SOURCES REPORT\n${'='.repeat(60)}\n`;
    text += `Base Tables: ${s.totalBaseTables} | With DDL: ${s.totalWithDDL} | Columns Used: ${s.totalColumnsUsed} | Joins: ${s.totalJoins} | CTEs: ${s.totalCTEs}\n`;
    text += `${'='.repeat(60)}\n\n`;

    report.tables.forEach(tbl => {
        text += `TABLE: ${tbl.name.toUpperCase()}${tbl.hasDDL ? ' [DDL ✔]' : ' [No DDL]'}`;
        if (tbl.aliases.length > 0) text += ` (aliases: ${tbl.aliases.join(', ')})`;
        text += `\n${'-'.repeat(40)}\n`;

        text += `  Columns Referenced (${tbl.usedColumns.length}): ${tbl.usedColumns.length > 0 ? tbl.usedColumns.join(', ') : 'None traced'}\n`;

        if (tbl.hasDDL && tbl.unusedDDLColumns.length > 0) {
            text += `  Unused DDL Columns (${tbl.unusedDDLColumns.length}): ${tbl.unusedDDLColumns.join(', ')}\n`;
        }

        if (tbl.joins.length > 0) {
            text += `  Joins (${tbl.joins.length}):\n`;
            tbl.joins.forEach(j => {
                const blockLabel = j.blockOwner === 'main_query_output' ? 'Final Query' : j.blockOwner;
                text += `    ${j.joinType} → ${j.partner} [in: ${blockLabel}] ON ${j.condition}\n`;
            });
        }

        if (tbl.consumers.length > 0) {
            text += `  Downstream Consumers: ${tbl.consumers.map(c => c.name === 'main_query_output' ? 'Final Query Output' : c.name).join(', ')}\n`;
        }
        text += `\n`;
    });

    return text;
}

function generateTableSourcesCSV(report) {
    if (!report || !report.tables || report.tables.length === 0) return 'Table,Has DDL,Aliases,Columns Used,Unused DDL Columns,Joins,Downstream Consumers\n';

    let csv = 'Table,Has DDL,Aliases,Columns Used,Unused DDL Columns,Joins,Downstream Consumers\n';
    report.tables.forEach(tbl => {
        const escapeCsv = (str) => `"${(str || '').replace(/"/g, '""')}"`;
        csv += [
            escapeCsv(tbl.name),
            tbl.hasDDL ? 'Yes' : 'No',
            escapeCsv(tbl.aliases.join('; ')),
            escapeCsv(tbl.usedColumns.join('; ')),
            escapeCsv(tbl.unusedDDLColumns.join('; ')),
            escapeCsv(tbl.joins.map(j => `${j.joinType} → ${j.partner} ON ${j.condition}`).join('; ')),
            escapeCsv(tbl.consumers.map(c => c.name === 'main_query_output' ? 'Final Query Output' : c.name).join('; '))
        ].join(',') + '\n';
    });
    return csv;
}

// ============================================================================
// 3. CANVAS CONTROLLER & VIEWPORT PAN/ZOOM MANAGEMENT
// ============================================================================

function renderMindMap(parsedData, keepExistingPositions = false) {
    currentEngine = 'svg';
    currentParsedData = parsedData;
    const startT = performance.now();

    const cyContainer = document.getElementById('cy-canvas');
    const emptyState = document.getElementById('canvas-empty-state');

    const totalTables = Object.values(parsedData.tables).filter(t => t.type === 'table').length;
    const totalCTEs = Object.keys(parsedData.ctes).length;
    const totalJoins = parsedData.joins.length;
    let totalColumns = 0;
    Object.values(parsedData.tables).forEach(t => { totalColumns += (t.columns ? t.columns.length : 0); });

    if (document.getElementById('stat-tables')) document.getElementById('stat-tables').textContent = totalTables;
    if (document.getElementById('stat-ctes')) document.getElementById('stat-ctes').textContent = totalCTEs;
    if (document.getElementById('stat-joins')) document.getElementById('stat-joins').textContent = totalJoins;
    if (document.getElementById('stat-cols')) document.getElementById('stat-cols').textContent = totalColumns;

    if (totalTables === 0 && totalCTEs === 0) {
        if (emptyState) emptyState.style.display = 'flex';
        if (cyContainer) cyContainer.innerHTML = '';
        return;
    } else {
        if (emptyState) emptyState.style.display = 'none';
    }

    // 100% NATIVE SVG CANVAS ENGINE WITH COLUMN-SPECIFIC ARROWS & DRAG/ZOOM (CYTOSCAPE DEPRECATED)
    renderNativeSVGCanvas(parsedData, keepExistingPositions);
    const elapsed = (performance.now() - startT).toFixed(2);
    addDiagnosticLog('success', `Native High-Def SVG Schematic rendered in ${elapsed}ms (Column-level lineage active).`);
}

function updateViewportTransform(targetElement = null) {
    const viewportGroup = targetElement || document.getElementById('svg-viewport-group');
    if (viewportGroup) {
        viewportGroup.setAttribute('transform', `translate(${currentCanvasPanX}, ${currentCanvasPanY}) scale(${currentCanvasZoom})`);
    }
}

/**
 * 100% Native DOM/SVG Renderer supporting:
 * 1. Specific Column-to-Column / Column-to-Table arrows
 * 2. Click & Drag Table nodes
 * 3. Mouse wheel Zoom In/Out & Canvas Pan
 */
function renderNativeSVGCanvas(parsedData, keepExistingPositions = false) {
    const cyContainer = document.getElementById('cy-canvas');
    if (!cyContainer) return;
    cyContainer.innerHTML = '';
    cyContainer.style.overflow = 'hidden';
    cyContainer.style.cursor = 'grab';

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.userSelect = 'none';

    const defs = document.createElementNS(svgNS, 'defs');
    let defsHTML = `
        <marker id="arrow-join" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#004B87" />
        </marker>
        <marker id="arrow-join-final" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#EA580C" />
        </marker>
        <marker id="arrow-flow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#006644" />
        </marker>
    `;
    Object.keys(parsedData.tables).forEach((key, idx) => {
        const color = getEntityColor(key, parsedData, idx);
        const safeId = key.replace(/[^a-zA-Z0-9_-]/g, '_');
        defsHTML += `
            <marker id="arrow-flow-${safeId}" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="${color}" />
            </marker>
            <marker id="arrow-join-${safeId}" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="${color}" />
            </marker>
        `;
    });
    defs.innerHTML = defsHTML;
    svg.appendChild(defs);

    // Spotlight Lineage Helpers (Option 2: Interactive Hover Path Highlighting)
    const getConnectedLineage = (startKeys) => {
        const activeNodes = new Set(startKeys);
        const queueUp = [...startKeys];
        const visitedUp = new Set(startKeys);
        while (queueUp.length > 0) {
            const curr = queueUp.shift();
            parsedData.flows.forEach(f => {
                if (f.target === curr && !visitedUp.has(f.source)) {
                    visitedUp.add(f.source);
                    activeNodes.add(f.source);
                    queueUp.push(f.source);
                }
            });
        }
        const queueDown = [...startKeys];
        const visitedDown = new Set(startKeys);
        while (queueDown.length > 0) {
            const curr = queueDown.shift();
            parsedData.flows.forEach(f => {
                if (f.source === curr && !visitedDown.has(f.target)) {
                    visitedDown.add(f.target);
                    activeNodes.add(f.target);
                    queueDown.push(f.target);
                }
            });
        }
        return activeNodes;
    };

    const activateSpotlight = (activeKeys) => {
        if (!isSpotlightEnabled) return;
        const allNodes = svg.querySelectorAll('.mindmap-node-group');
        const allEdges = svg.querySelectorAll('.mindmap-edge-element');
        allNodes.forEach(node => {
            const k = node.getAttribute('data-node-key');
            if (activeKeys.has(k)) {
                node.style.opacity = '1.0';
                node.style.filter = 'drop-shadow(0px 6px 16px rgba(0, 0, 0, 0.25))';
            } else {
                node.style.opacity = '0.15';
                node.style.filter = 'none';
            }
        });
        allEdges.forEach(edge => {
            const src = edge.getAttribute('data-edge-source');
            const tgt = edge.getAttribute('data-edge-target');
            if (activeKeys.has(src) && activeKeys.has(tgt)) {
                edge.style.opacity = '1.0';
                edge.style.strokeWidth = (parseFloat(edge.getAttribute('data-orig-stroke-width') || 2) + 1.5) + 'px';
                edge.style.filter = 'drop-shadow(0px 2px 6px rgba(0,0,0,0.3))';
            } else {
                edge.style.opacity = '0.1';
                edge.style.strokeWidth = (edge.getAttribute('data-orig-stroke-width') || 2) + 'px';
                edge.style.filter = 'none';
            }
        });
    };

    const deactivateSpotlight = () => {
        const allNodes = svg.querySelectorAll('.mindmap-node-group');
        const allEdges = svg.querySelectorAll('.mindmap-edge-element');
        allNodes.forEach(node => {
            node.style.opacity = '1.0';
            node.style.filter = 'none';
        });
        allEdges.forEach(edge => {
            edge.style.opacity = '1.0';
            edge.style.strokeWidth = (edge.getAttribute('data-orig-stroke-width') || 2) + 'px';
            edge.style.filter = 'none';
        });
    };

    const viewportGroup = document.createElementNS(svgNS, 'g');
    viewportGroup.setAttribute('id', 'svg-viewport-group');
    updateViewportTransform(viewportGroup);
    svg.appendChild(viewportGroup);

    // Compute Topological Depth (Layering from Left to Right based on dependency graph)
    const depthCache = {};
    const getDepth = (key, visited = new Set()) => {
        if (depthCache[key] !== undefined) return depthCache[key];
        const entity = parsedData.tables[key];
        if (!entity || entity.type === 'table') {
            depthCache[key] = 0;
            return 0;
        }
        if (visited.has(key)) return 0; // avoid dependency cycles
        visited.add(key);

        const upstreamKeys = parsedData.flows.filter(f => f.target === key).map(f => f.source);
        let maxUpstreamDepth = -1;
        upstreamKeys.forEach(upKey => {
            if (upKey !== key && parsedData.tables[upKey]) {
                const d = getDepth(upKey, new Set(visited));
                if (d > maxUpstreamDepth) maxUpstreamDepth = d;
            }
        });

        let calculated = maxUpstreamDepth + 1;
        if (entity.type === 'cte' && calculated < 1) calculated = 1;
        if (entity.type === 'output' && calculated < 1) calculated = 2;

        depthCache[key] = calculated;
        return calculated;
    };

    // First pass: ensure all base depths are populated
    Object.keys(parsedData.tables).forEach(key => getDepth(key));

    // Smart Horizontal Offsetting (Late-Bound Placement): right-shift base/upstream tables to the column immediately adjacent (minConsumerDepth - 1) to their earliest downstream consumer
    Object.keys(parsedData.tables).forEach(key => {
        const entity = parsedData.tables[key];
        if (entity && entity.type !== 'output') {
            const consumers = new Set();
            parsedData.flows.forEach(f => {
                if (f.source === key && f.target !== key && parsedData.tables[f.target]) consumers.add(f.target);
            });
            parsedData.joins.forEach(j => {
                if (j.source === key && j.blockOwner && j.blockOwner !== key && parsedData.tables[j.blockOwner]) consumers.add(j.blockOwner);
                if (j.target === key && j.blockOwner && j.blockOwner !== key && parsedData.tables[j.blockOwner]) consumers.add(j.blockOwner);
                if (j.source === key && j.target !== key && parsedData.tables[j.target]) consumers.add(j.target);
                if (j.target === key && j.source !== key && parsedData.tables[j.source]) consumers.add(j.source);
            });
            if (consumers.size > 0) {
                const minConsumerDepth = Math.min(...Array.from(consumers).map(c => depthCache[c] !== undefined ? depthCache[c] : getDepth(c)));
                if (minConsumerDepth - 1 > (depthCache[key] || 0)) {
                    depthCache[key] = minConsumerDepth - 1;
                }
            }
        }
    });

    let maxComputedDepth = 0;
    Object.keys(parsedData.tables).forEach(key => {
        const entity = parsedData.tables[key];
        if (entity && entity.type !== 'output') {
            const d = depthCache[key] !== undefined ? depthCache[key] : getDepth(key);
            if (d > maxComputedDepth) maxComputedDepth = d;
        }
    });

    const depthNodesMap = {};
    Object.keys(parsedData.tables).forEach(key => {
        const entity = parsedData.tables[key];
        let d = depthCache[key] !== undefined ? depthCache[key] : getDepth(key);
        if (entity && entity.type === 'output') {
            d = Math.max(d, maxComputedDepth + 1);
        }
        if (!depthNodesMap[d]) depthNodesMap[d] = [];
        depthNodesMap[d].push(key);
    });

    // Sort nodes within each column so tables and CTEs stack cleanly
    Object.keys(depthNodesMap).forEach(dKey => {
        const d = parseInt(dKey, 10);
        const nodes = depthNodesMap[dKey];
        nodes.sort((a, b) => {
            const tA = parsedData.tables[a].type;
            const tB = parsedData.tables[b].type;
            if (tA === 'table' && tB !== 'table') return -1;
            if (tA !== 'table' && tB === 'table') return 1;
            return a.localeCompare(b);
        });

        let currentY = 40;
        nodes.forEach(key => {
            const entity = parsedData.tables[key];
            const colList = entity.columns || [];
            const boxHeight = Math.max(140, Math.min(colList.length, 12) * 20 + 56);

            if (!keepExistingPositions || !persistentNodePositions[key]) {
                const posX = 60 + d * 460;
                persistentNodePositions[key] = { x: posX, y: currentY, width: 330, height: boxHeight };
            } else {
                persistentNodePositions[key].height = boxHeight;
            }
            currentY += boxHeight + 48; // Dynamic clean vertical margin between stacked tables
        });
    });

    // Compute precise column anchors (for Column-to-Column arrows)
    const colAnchorMap = {};
    Object.keys(parsedData.tables).forEach((key) => {
        const entity = parsedData.tables[key];
        const pos = persistentNodePositions[key];
        if (!pos || hiddenNodeKeys.has(key)) return;

        const colList = entity.columns || [];
        const displayedCols = colList.slice(0, 12);
        displayedCols.forEach((col, i) => {
            const rowY = pos.y + 48 + i * 20;
            colAnchorMap[`${key}.${col.name.toLowerCase()}`] = {
                leftX: pos.x,
                rightX: pos.x + pos.width,
                y: rowY - 4,
                tableKey: key
            };
        });
    });

    // Container group for edges (drawn behind nodes)
    const edgesGroup = document.createElementNS(svgNS, 'g');
    edgesGroup.setAttribute('id', 'svg-edges-group');
    viewportGroup.appendChild(edgesGroup);

    // Container group for nodes
    const nodesGroup = document.createElementNS(svgNS, 'g');
    nodesGroup.setAttribute('id', 'svg-nodes-group');
    viewportGroup.appendChild(nodesGroup);

    // Draw Joins specifically from source column to referenced target column
    // Draw Joins specifically from source column to referenced target column (with Triad Hubs & Block Ownership)
    const addedEdges = new Set();
    parsedData.joins.forEach((j) => {
        const isFinalOutput = j.blockOwner === 'main_query_output';
        if (isFinalOutput && !showFinalJoins) return;
        if (!isFinalOutput && !showCteJoins) return;

        const pos1 = persistentNodePositions[j.source];
        const pos2 = persistentNodePositions[j.target];
        if (!pos1 || !pos2 || j.source === j.target || hiddenNodeKeys.has(j.source) || hiddenNodeKeys.has(j.target)) return;

        let startX = pos1.x + pos1.width;
        let startY = pos1.y + pos1.height / 2;
        let endX = pos2.x;
        let endY = pos2.y + pos2.height / 2;

        const condMatch = j.condition.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
        if (condMatch) {
            const a1 = condMatch[1].toLowerCase(), c1 = condMatch[2].toLowerCase();
            const a2 = condMatch[3].toLowerCase(), c2 = condMatch[4].toLowerCase();
            const t1 = parsedData.aliasMap[a1] || a1;
            const t2 = parsedData.aliasMap[a2] || a2;

            if (t1 === j.source && t2 === j.target && colAnchorMap[`${j.source}.${c1}`] && colAnchorMap[`${j.target}.${c2}`]) {
                const anc1 = colAnchorMap[`${j.source}.${c1}`];
                const anc2 = colAnchorMap[`${j.target}.${c2}`];
                startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                startY = anc1.y;
                endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                endY = anc2.y;
            } else if (t2 === j.source && t1 === j.target && colAnchorMap[`${j.source}.${c2}`] && colAnchorMap[`${j.target}.${c1}`]) {
                const anc1 = colAnchorMap[`${j.source}.${c2}`];
                const anc2 = colAnchorMap[`${j.target}.${c1}`];
                startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                startY = anc1.y;
                endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                endY = anc2.y;
            }
        }

        let joinColor = '#004B87';
        let strokeW = '2.5';
        let markerId = 'arrow-join';
        let badgeLabel = j.joinType;
        let badgeBg = '#FFFFFF';
        let badgeBorder = '#004B87';
        let badgeTextColor = '#004B87';

        if (isFinalOutput) {
            joinColor = '#EA580C'; // Vibrant Orange / Rust
            strokeW = '3.5';
            markerId = 'arrow-join-final';
            badgeLabel = `[FINAL OUTPUT] ${j.joinType}`;
            badgeBg = '#FFF7ED';
            badgeBorder = '#F97316';
            badgeTextColor = '#C2410C';
        } else if (j.blockOwner) {
            const ownerIdx = Object.keys(parsedData.tables).indexOf(j.blockOwner);
            joinColor = getEntityColor(j.blockOwner, parsedData, ownerIdx !== -1 ? ownerIdx : 0);
            const safeOwnerId = j.blockOwner.replace(/[^a-zA-Z0-9_-]/g, '_');
            markerId = `arrow-join-${safeOwnerId}`;
            strokeW = '2.5';
            badgeLabel = `[ON: ${j.blockOwner.toUpperCase()}] ${j.joinType}`;
            badgeBg = '#F8FAFC';
            badgeBorder = joinColor;
            badgeTextColor = joinColor;
        }

        const drawJoinArrowToTitleRow = (fromKey, toKey) => {
            const pFrom = persistentNodePositions[fromKey];
            const pTo = persistentNodePositions[toKey];
            if (!pFrom || !pTo || hiddenNodeKeys.has(fromKey) || hiddenNodeKeys.has(toKey)) return;

            let sX = pFrom.x < pTo.x ? pFrom.x + pFrom.width : pFrom.x;
            let sY = pFrom.y + 20; // Hit exact Title Row of source box
            let eX = pFrom.x < pTo.x ? pTo.x : pTo.x + pTo.width;
            let eY = pTo.y + 20; // Hit exact same overlay Title Row center point of target block

            const offset = Math.abs(eX - sX) * 0.45;
            const c1X = sX + (sX < eX ? offset : -offset);
            const c2X = eX + (sX < eX ? -offset : offset);
            const pathD = `M ${sX} ${sY} C ${c1X} ${sY}, ${c2X} ${eY}, ${eX} ${eY}`;

            const g = document.createElementNS(svgNS, 'g');
            g.style.cursor = 'pointer';

            const path = document.createElementNS(svgNS, 'path');
            path.setAttribute('d', pathD);
            path.setAttribute('stroke', joinColor);
            path.setAttribute('stroke-width', strokeW);
            path.setAttribute('fill', 'none');
            path.setAttribute('marker-end', `url(#${markerId})`);
            g.appendChild(path);

            const badgeCenterPointX = (sX + eX) / 2;
            const badgeCenterPointY = (sY + eY) / 2 - 10;

            const badgeW = Math.max(130, badgeLabel.length * 6.5 + 24);
            const bg = document.createElementNS(svgNS, 'rect');
            bg.setAttribute('x', badgeCenterPointX - badgeW / 2);
            bg.setAttribute('y', badgeCenterPointY - 13);
            bg.setAttribute('width', badgeW);
            bg.setAttribute('height', '24');
            bg.setAttribute('fill', badgeBg);
            bg.setAttribute('stroke', badgeBorder);
            bg.setAttribute('stroke-width', '1.5');
            bg.setAttribute('rx', '4');
            g.appendChild(bg);

            const text = document.createElementNS(svgNS, 'text');
            text.setAttribute('x', badgeCenterPointX);
            text.setAttribute('y', badgeCenterPointY + 4);
            text.setAttribute('text-anchor', 'middle');
            text.setAttribute('font-family', 'Arial, sans-serif');
            text.setAttribute('font-size', '11');
            text.setAttribute('font-weight', 'bold');
            text.setAttribute('fill', badgeTextColor);
            text.textContent = badgeLabel;
            g.appendChild(text);

            g.setAttribute('data-edge-source', fromKey);
            g.setAttribute('data-edge-target', toKey);
            g.setAttribute('data-orig-stroke-width', strokeW);
            g.classList.add('mindmap-edge-element');
            g.style.transition = 'opacity 0.15s ease, filter 0.15s ease';

            g.addEventListener('click', () => {
                populateEdgeInspector({ edgeType: 'join', joinDetails: j });
            });

            g.addEventListener('mouseenter', () => {
                if (!isDraggingNode && !isPanningCanvas) {
                    activateSpotlight(getConnectedLineage([j.source, j.target, j.blockOwner].filter(Boolean)));
                }
            });
            g.addEventListener('mouseleave', () => {
                if (!isDraggingNode && !isPanningCanvas) {
                    deactivateSpotlight();
                }
            });

            edgesGroup.appendChild(g);
            addedEdges.add(`${fromKey}->${toKey}_join_${j.joinType}`);
        };

        const posOwner = persistentNodePositions[j.blockOwner];
        if (posOwner && j.blockOwner !== j.source && j.blockOwner !== j.target && !hiddenNodeKeys.has(j.blockOwner)) {
            drawJoinArrowToTitleRow(j.source, j.blockOwner);
            drawJoinArrowToTitleRow(j.target, j.blockOwner);
        } else {
            drawJoinArrowToTitleRow(j.source, j.target);
        }
    });

    // Draw Data Flow / Query Flow paths with precise column-to-column / column-to-table targeting
    parsedData.flows.forEach((f) => {
        const flowKey = `${f.source}->${f.target}`;
        const pos1 = persistentNodePositions[f.source];
        const pos2 = persistentNodePositions[f.target];
        if (!pos1 || !pos2 || hiddenNodeKeys.has(f.source) || hiddenNodeKeys.has(f.target) || f.source === f.target) return;

        const flowColor = getEntityColor(f.source, parsedData, Object.keys(parsedData.tables).indexOf(f.source));
        const safeId = f.source.replace(/[^a-zA-Z0-9_-]/g, '_');
        const markerId = `arrow-flow-${safeId}`;

        // Collect specific column pairs contributed by source entity to target entity
        const colPairs = [];
        const tgtEntity = parsedData.tables[f.target];
        if (tgtEntity && tgtEntity.columns) {
            tgtEntity.columns.forEach(tgtCol => {
                const matchesSource = (tgtCol.srcTables && tgtCol.srcTables.includes(f.source)) || (tgtCol.srcTable === f.source);
                if (matchesSource && tgtCol.srcCol) {
                    colPairs.push({ srcCol: tgtCol.srcCol, tgtCol: tgtCol.name });
                } else if (!tgtCol.srcTable && (!tgtCol.srcTables || tgtCol.srcTables.length === 0) && parsedData.tables[f.source] && parsedData.tables[f.source].columns) {
                    const hasCol = parsedData.tables[f.source].columns.some(c => c.name.toLowerCase() === (tgtCol.srcCol || tgtCol.name).toLowerCase());
                    if (hasCol) {
                        colPairs.push({ srcCol: tgtCol.srcCol || tgtCol.name, tgtCol: tgtCol.name });
                    }
                }
            });
        }

        if (colPairs.length > 0) {
            colPairs.forEach((pair) => {
                const pairKey = `${flowKey}_${pair.srcCol}->${pair.tgtCol}`;
                if (addedEdges.has(pairKey)) return;

                const anc1 = colAnchorMap[`${f.source}.${pair.srcCol.toLowerCase()}`];
                const anc2 = colAnchorMap[`${f.target}.${pair.tgtCol.toLowerCase()}`];

                let startX = pos1.x + pos1.width;
                let startY = pos1.y + pos1.height / 2;
                let endX = pos2.x;
                let endY = pos2.y + pos2.height / 2;

                if (anc1 && anc2) {
                    startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                    startY = anc1.y;
                    endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                    endY = anc2.y;
                } else if (anc2) {
                    startX = pos1.x < pos2.x ? pos1.x + pos1.width : pos1.x;
                    startY = pos1.y + pos1.height / 2;
                    endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                    endY = anc2.y;
                } else if (anc1) {
                    startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                    startY = anc1.y;
                    endX = pos1.x < pos2.x ? pos2.x : pos2.x + pos2.width;
                    endY = pos2.y + pos2.height / 2;
                }

                const offset = Math.abs(endX - startX) * 0.4;
                const c1X = startX + (startX < endX ? offset : -offset);
                const c2X = endX + (startX < endX ? -offset : offset);
                const pathD = `M ${startX} ${startY} C ${c1X} ${startY}, ${c2X} ${endY}, ${endX} ${endY}`;

                const path = document.createElementNS(svgNS, 'path');
                path.setAttribute('d', pathD);
                path.setAttribute('stroke', flowColor);
                path.setAttribute('stroke-width', '2');
                path.setAttribute('stroke-dasharray', '5,5');
                path.setAttribute('fill', 'none');
                path.setAttribute('marker-end', `url(#${markerId})`);
                path.style.cursor = 'pointer';

                path.setAttribute('data-edge-source', f.source);
                path.setAttribute('data-edge-target', f.target);
                path.setAttribute('data-orig-stroke-width', '2');
                path.classList.add('mindmap-edge-element');
                path.style.transition = 'opacity 0.15s ease, filter 0.15s ease, stroke-width 0.15s ease';

                path.addEventListener('click', () => {
                    populateEdgeInspector(f);
                });

                path.addEventListener('mouseenter', () => {
                    if (!isDraggingNode && !isPanningCanvas) {
                        activateSpotlight(getConnectedLineage([f.source, f.target]));
                    }
                });
                path.addEventListener('mouseleave', () => {
                    if (!isDraggingNode && !isPanningCanvas) {
                        deactivateSpotlight();
                    }
                });

                edgesGroup.appendChild(path);
                addedEdges.add(pairKey);
            });
            return;
        }

        if (addedEdges.has(flowKey) || f.flowType === 'Join Flow') return;
        let startX = pos1.x + pos1.width;
        let startY = pos1.y + pos1.height / 2;
        let endX = pos2.x;
        let endY = pos2.y + pos2.height / 2;

        const offset = Math.abs(endX - startX) * 0.4;
        const c1X = startX + (startX < endX ? offset : -offset);
        const c2X = endX + (startX < endX ? -offset : offset);
        const pathD = `M ${startX} ${startY} C ${c1X} ${startY}, ${c2X} ${endY}, ${endX} ${endY}`;

        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', pathD);
        path.setAttribute('stroke', flowColor);
        path.setAttribute('stroke-width', '2');
        path.setAttribute('stroke-dasharray', '5,5');
        path.setAttribute('fill', 'none');
        path.setAttribute('marker-end', `url(#${markerId})`);
        path.style.cursor = 'pointer';

        path.setAttribute('data-edge-source', f.source);
        path.setAttribute('data-edge-target', f.target);
        path.setAttribute('data-orig-stroke-width', '2');
        path.classList.add('mindmap-edge-element');
        path.style.transition = 'opacity 0.15s ease, filter 0.15s ease, stroke-width 0.15s ease';

        path.addEventListener('click', () => {
            populateEdgeInspector(f);
        });

        path.addEventListener('mouseenter', () => {
            if (!isDraggingNode && !isPanningCanvas) {
                activateSpotlight(getConnectedLineage([f.source, f.target]));
            }
        });
        path.addEventListener('mouseleave', () => {
            if (!isDraggingNode && !isPanningCanvas) {
                deactivateSpotlight();
            }
        });

        edgesGroup.appendChild(path);
        addedEdges.add(flowKey);
    });

    // Draw Table Nodes (Draggable!)
    Object.keys(parsedData.tables).forEach((key, idx) => {
        const entity = parsedData.tables[key];
        const pos = persistentNodePositions[key];
        if (!pos || hiddenNodeKeys.has(key)) return;

        const g = document.createElementNS(svgNS, 'g');
        g.style.cursor = 'grab';
        g.setAttribute('data-node-key', key);
        g.classList.add('mindmap-node-group');
        g.style.transition = 'opacity 0.15s ease, filter 0.15s ease';

        const nodeColor = getEntityColor(key, parsedData, idx);
        let borderColor = entity.type === 'output' ? '#CC4400' : nodeColor;
        let badge = entity.type === 'table' ? '[TABLE]' : (entity.type === 'cte' ? '[CTE]' : '[OUTPUT]');

        const shadow = document.createElementNS(svgNS, 'rect');
        shadow.setAttribute('x', pos.x + 3);
        shadow.setAttribute('y', pos.y + 3);
        shadow.setAttribute('width', pos.width);
        shadow.setAttribute('height', pos.height);
        shadow.setAttribute('fill', '#CCCCCC');
        g.appendChild(shadow);

        const box = document.createElementNS(svgNS, 'rect');
        box.setAttribute('x', pos.x);
        box.setAttribute('y', pos.y);
        box.setAttribute('width', pos.width);
        box.setAttribute('height', pos.height);
        box.setAttribute('fill', '#FFFFFF');
        box.setAttribute('stroke', borderColor);
        box.setAttribute('stroke-width', '2');
        g.appendChild(box);

        const header = document.createElementNS(svgNS, 'rect');
        header.setAttribute('x', pos.x);
        header.setAttribute('y', pos.y);
        header.setAttribute('width', pos.width);
        header.setAttribute('height', '28');
        header.setAttribute('fill', borderColor);
        g.appendChild(header);

        const titleText = document.createElementNS(svgNS, 'text');
        titleText.setAttribute('x', pos.x + 10);
        titleText.setAttribute('y', pos.y + 18);
        titleText.setAttribute('font-family', 'Arial, sans-serif');
        titleText.setAttribute('font-size', '12');
        titleText.setAttribute('font-weight', 'bold');
        titleText.setAttribute('fill', '#FFFFFF');
        titleText.textContent = `${badge} ${entity.name.toUpperCase()}`;
        g.appendChild(titleText);

        if (entity.type === 'table' && !entity.hasDDL) {
            const warnIcon = document.createElementNS(svgNS, 'text');
            warnIcon.setAttribute('x', pos.x + pos.width - 24);
            warnIcon.setAttribute('y', pos.y + 19);
            warnIcon.setAttribute('font-size', '14');
            warnIcon.setAttribute('title', 'No CREATE TABLE script attached. Double click to add.');
            warnIcon.style.cursor = 'pointer';
            warnIcon.textContent = '⚠️';
            g.appendChild(warnIcon);
        }

        const cols = entity.columns ? entity.columns.slice(0, 12) : [];
        cols.forEach((col, i) => {
            const rowY = pos.y + 48 + i * 20;
            const colText = document.createElementNS(svgNS, 'text');
            colText.setAttribute('x', pos.x + 10);
            colText.setAttribute('y', rowY);
            colText.setAttribute('font-family', 'Consolas, monospace');
            colText.setAttribute('font-size', '11');
            colText.setAttribute('fill', '#222222');
            let prefix = col.isPK ? 'PK ' : (col.isFK ? 'FK ' : '   ');
            let renameSuffix = '';
            if (col.srcCol && col.srcCol.toLowerCase() !== col.name.toLowerCase()) {
                renameSuffix = ` (← ${col.tblPrefix ? col.tblPrefix + '.' : ''}${col.srcCol})`;
            }
            colText.textContent = `${prefix}${col.name}${renameSuffix} [${col.type}]`;
            g.appendChild(colText);
        });

        if (cols.length === 0 && entity.type === 'table' && !entity.hasDDL) {
            const noColText = document.createElementNS(svgNS, 'text');
            noColText.setAttribute('x', pos.x + 12);
            noColText.setAttribute('y', pos.y + 54);
            noColText.setAttribute('font-family', 'Consolas, monospace');
            noColText.setAttribute('font-size', '11');
            noColText.setAttribute('font-style', 'italic');
            noColText.setAttribute('fill', '#D97706');
            noColText.textContent = '⚠️ Double-click to attach CREATE TABLE';
            g.appendChild(noColText);
        }

        if (entity.columns && entity.columns.length > 12) {
            const moreText = document.createElementNS(svgNS, 'text');
            moreText.setAttribute('x', pos.x + 10);
            moreText.setAttribute('y', pos.y + 48 + 12 * 20);
            moreText.setAttribute('font-family', 'Consolas, monospace');
            moreText.setAttribute('font-size', '10');
            moreText.setAttribute('font-style', 'italic');
            moreText.setAttribute('fill', '#666666');
            moreText.textContent = `... (+${entity.columns.length - 12} more columns)`;
            g.appendChild(moreText);
        }

        // Attach Node Dragging, Double Click to attach DDL, Right-Click to Hide, and Spotlight Hover
        g.addEventListener('mousedown', (evt) => {
            if (evt.button !== 0) return; // Only left click drags
            evt.stopPropagation();
            isDraggingNode = true;
            draggedNodeKey = key;
            dragStartX = evt.clientX;
            dragStartY = evt.clientY;
            origNodeX = persistentNodePositions[key].x;
            origNodeY = persistentNodePositions[key].y;
            g.style.cursor = 'grabbing';
            populateNodeInspector(entity, key);
        });

        g.addEventListener('dblclick', (evt) => {
            evt.stopPropagation();
            if (entity.type === 'table') {
                openDDLModal(entity.name, entity.rawDDL);
            }
        });

        g.addEventListener('contextmenu', (evt) => {
            evt.preventDefault();
            evt.stopPropagation();
            hiddenNodeKeys.add(key);
            addDiagnosticLog('info', `Box "${entity.name.toUpperCase()}" hidden via right-click.`);
            renderNativeSVGCanvas(currentParsedData, true);
            updateHiddenNodesUI();
        });

        g.addEventListener('mouseenter', () => {
            if (!isDraggingNode && !isPanningCanvas) {
                activateSpotlight(getConnectedLineage([key]));
            }
        });
        g.addEventListener('mouseleave', () => {
            if (!isDraggingNode && !isPanningCanvas) {
                deactivateSpotlight();
            }
        });

        nodesGroup.appendChild(g);
    });

    // Attach Mouse Wheel Pan & Zoom to SVG Canvas
    svg.addEventListener('wheel', (evt) => {
        evt.preventDefault();
        const zoomFactor = evt.deltaY < 0 ? 1.15 : (1 / 1.15);
        let newZoom = currentCanvasZoom * zoomFactor;
        if (newZoom < 0.15) newZoom = 0.15;
        if (newZoom > 5.0) newZoom = 5.0;

        const rect = svg.getBoundingClientRect();
        const mouseX = evt.clientX - rect.left;
        const mouseY = evt.clientY - rect.top;

        // Keep focal point invariant during zoom
        currentCanvasPanX = mouseX - (mouseX - currentCanvasPanX) * (newZoom / currentCanvasZoom);
        currentCanvasPanY = mouseY - (mouseY - currentCanvasPanY) * (newZoom / currentCanvasZoom);
        currentCanvasZoom = newZoom;

        updateViewportTransform();
    }, { passive: false });

    // Attach Canvas Panning (`mousedown` on empty background)
    svg.addEventListener('mousedown', (evt) => {
        if (evt.target === svg || evt.target === cyContainer) {
            isPanningCanvas = true;
            panStartX = evt.clientX;
            panStartY = evt.clientY;
            origPanX = currentCanvasPanX;
            origPanY = currentCanvasPanY;
            cyContainer.style.cursor = 'grabbing';
        }
    });

    cyContainer.appendChild(svg);
    updateViewportTransform(viewportGroup);
    updateHiddenNodesUI();
}

// Global Drag & Pan Controller (`mousemove` and `mouseup` on window)
window.addEventListener('mousemove', (evt) => {
    if (isDraggingNode && draggedNodeKey && persistentNodePositions[draggedNodeKey]) {
        const dx = (evt.clientX - dragStartX) / currentCanvasZoom;
        const dy = (evt.clientY - dragStartY) / currentCanvasZoom;
        persistentNodePositions[draggedNodeKey].x = origNodeX + dx;
        persistentNodePositions[draggedNodeKey].y = origNodeY + dy;
        if (currentParsedData && currentEngine === 'svg') {
            renderNativeSVGCanvas(currentParsedData, true); // Re-render smoothly while keeping updated positions
        }
    } else if (isPanningCanvas) {
        currentCanvasPanX = origPanX + (evt.clientX - panStartX);
        currentCanvasPanY = origPanY + (evt.clientY - panStartY);
        updateViewportTransform();
    }
});

window.addEventListener('mouseup', () => {
    if (isDraggingNode) {
        isDraggingNode = false;
        draggedNodeKey = null;
    }
    if (isPanningCanvas) {
        isPanningCanvas = false;
        const cyContainer = document.getElementById('cy-canvas');
        if (cyContainer) cyContainer.style.cursor = 'grab';
    }
});

// ============================================================================
// 4. ELEMENT INSPECTOR RENDERER
// ============================================================================

// Helper: Recursively trace ultimate source base tables for any column across CTEs
function getUltimateColumnSources(entityKey, colName, parsedData, visited = new Set()) {
    const traceKey = `${entityKey}.${colName.toLowerCase()}`;
    if (visited.has(traceKey)) return [];
    visited.add(traceKey);

    const entity = parsedData.tables[entityKey];
    if (!entity) return [];

    if (entity.type === 'table') {
        const colDef = (entity.columns || []).find(c => c.name.toLowerCase() === colName.toLowerCase());
        return [{
            table: entityKey,
            column: colDef ? colDef.name : colName,
            type: colDef ? colDef.type : 'VARCHAR(255)'
        }];
    }

    const results = [];
    const incomingFlows = parsedData.flows.filter(f => f.target === entityKey && f.targetCol && f.targetCol.toLowerCase() === colName.toLowerCase() && f.flowType !== 'Join Flow');

    if (incomingFlows.length > 0) {
        incomingFlows.forEach(f => {
            results.push(...getUltimateColumnSources(f.source, f.sourceCol, parsedData, new Set(visited)));
        });
    } else {
        // Trace via column definition if flows didn't explicitly link it
        const colDef = (entity.columns || []).find(c => c.name.toLowerCase() === colName.toLowerCase());
        if (colDef) {
            // If the column has unionSources (from UNION arms), trace each arm separately
            if (colDef.unionSources && colDef.unionSources.length > 0) {
                colDef.unionSources.forEach(us => {
                    const srcColName = us.srcCol || colDef.srcCol || colName;
                    let upTbl = null;
                    if (us.tblPrefix) {
                        upTbl = parsedData.aliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
                    }
                    if (upTbl && parsedData.tables[upTbl]) {
                        results.push(...getUltimateColumnSources(upTbl, srcColName, parsedData, new Set(visited)));
                    } else {
                        // Search across all upstream tables for the column
                        const upstreamTables = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
                        for (const upKey of upstreamTables) {
                            if (parsedData.tables[upKey]) {
                                const hasCol = (parsedData.tables[upKey].columns || []).some(c => c.name.toLowerCase() === srcColName.toLowerCase());
                                if (hasCol) {
                                    results.push(...getUltimateColumnSources(upKey, srcColName, parsedData, new Set(visited)));
                                }
                            }
                        }
                    }
                });
            } else if (colDef.srcCol) {
                // Check srcTables array first (may contain multiple sources from UNION)
                const tablesToTrace = (colDef.srcTables && colDef.srcTables.length > 0) 
                    ? colDef.srcTables 
                    : (colDef.srcTable ? [colDef.srcTable] : []);
                
                if (tablesToTrace.length > 0) {
                    tablesToTrace.forEach(upTbl => {
                        if (parsedData.tables[upTbl]) {
                            results.push(...getUltimateColumnSources(upTbl, colDef.srcCol, parsedData, new Set(visited)));
                        }
                    });
                } else {
                    let upstreamTbl = colDef.tblPrefix ? (parsedData.aliasMap[colDef.tblPrefix.toLowerCase()] || colDef.tblPrefix.toLowerCase()) : null;
                    if (upstreamTbl && parsedData.tables[upstreamTbl]) {
                        results.push(...getUltimateColumnSources(upstreamTbl, colDef.srcCol, parsedData, new Set(visited)));
                    } else if (entity.sources && entity.sources.length > 0) {
                        entity.sources.forEach(srcTbl => {
                            if (parsedData.tables[srcTbl]) {
                                const hasCol = (parsedData.tables[srcTbl].columns || []).some(c => c.name.toLowerCase() === colDef.srcCol.toLowerCase());
                                if (hasCol || entity.sources.length === 1) {
                                    results.push(...getUltimateColumnSources(srcTbl, colDef.srcCol, parsedData, new Set(visited)));
                                }
                            }
                        });
                    }
                }
            }
        }
    }

    // Deduplicate exact table.column matches
    const seen = new Set();
    return results.filter(r => {
        const k = `${r.table}.${r.column.toLowerCase()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}

function populateNodeInspector(entity, nodeId) {
    const inspector = document.getElementById('inspector-content');
    if (!inspector || !entity) return;

    let typeBadge = entity.type === 'table' ? 'Source Table' : (entity.type === 'cte' ? 'CTE' : 'Output Query Node');
    let headerColor = entity.type === 'table' ? '#003366' : (entity.type === 'cte' ? '#006644' : '#CC4400');

    let html = `
        <div class="inspector-section-title" style="border-left-color: ${headerColor};">
            ${escapeHTML(entity.name.toUpperCase())} (${typeBadge})
        </div>
        <div style="margin-bottom: 12px; padding: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; display: flex; align-items: center; justify-content: space-between;">
            <div>
                <div style="font-size: 11px; font-weight: bold; color: #334155; text-transform: uppercase;">Lineage & Box Color</div>
                <div style="font-size: 11px; color: #64748B;">Customize node & outgoing arrow colors</div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <input type="color" id="inspector-color-picker" value="${getEntityColor(nodeId, currentParsedData)}" style="width: 32px; height: 28px; padding: 0; border: 1px solid #CBD5E1; border-radius: 4px; cursor: pointer;">
                <button id="btn-reset-entity-color" class="bom-btn bom-btn-sm" style="padding: 4px 8px; font-size: 11px;" title="Reset to default palette color">Reset</button>
            </div>
        </div>
        <table class="bom-table">
            <tbody>
                <tr><th style="width: 35%;">Entity Name</th><td><strong>${escapeHTML(entity.name)}</strong></td></tr>
                <tr><th>Type</th><td>${typeBadge}</td></tr>
                <tr><th>Total Columns</th><td>${entity.columns ? entity.columns.length : 0}</td></tr>
            </tbody>
        </table>
    `;

    html += `<div class="inspector-section-title">Column Inventory</div>`;
    if (entity.columns && entity.columns.length > 0) {
        html += `
            <table class="bom-table">
                <thead>
                    <tr>
                        <th>Key</th>
                        <th>Column Name</th>
                        <th>Source / Renamed From</th>
                        <th>Data Type</th>
                        <th>Foreign Reference</th>
                    </tr>
                </thead>
                <tbody>
        `;
        entity.columns.forEach(col => {
            let keyStr = col.isPK ? '<span class="badge-pk">PK</span>' : '';
            if (col.isFK) keyStr += '<span class="badge-fk">FK</span>';
            if (!keyStr) keyStr = '-';

            let sourceInfo = '-';
            if (col.srcCol && col.srcCol.toLowerCase() !== col.name.toLowerCase()) {
                sourceInfo = `<span style="background: #FEF3C7; color: #92400E; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: bold;">Renamed ← ${escapeHTML(col.tblPrefix ? col.tblPrefix + '.' : '')}${escapeHTML(col.srcCol)}</span>`;
            } else if (col.srcCol) {
                sourceInfo = `<span style="color: #64748B; font-size: 11px;">${escapeHTML(col.tblPrefix ? col.tblPrefix + '.' : '')}${escapeHTML(col.srcCol)}</span>`;
            }

            html += `
                <tr>
                    <td style="text-align: center;">${keyStr}</td>
                    <td><strong>${escapeHTML(col.name)}</strong></td>
                    <td>${sourceInfo}</td>
                    <td style="font-family: monospace; color: #004B87;">${escapeHTML(col.type)}</td>
                    <td style="font-size: 11px;">${escapeHTML(col.references || '-')}</td>
                </tr>
            `;
        });
        html += `</tbody></table>`;
    } else {
        html += `<p style="padding: 10px; color: #666; font-size: 11px; background: #FFF; border: 1px solid #CCC;">No columns loaded. Paste CREATE TABLE script in the 'Source Schema' tab and run parser to see column details.</p>`;
    }

    if (entity.type === 'cte' || entity.type === 'output') {
        html += `<div class="inspector-section-title">Ultimate Base Table Sources (Ignoring Transforms)</div>`;
        if (entity.columns && entity.columns.length > 0) {
            html += `
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>CTE / Output Column</th>
                            <th>Ultimate Source Table</th>
                            <th>Ultimate Source Column</th>
                            <th>Source Data Type</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            entity.columns.forEach(col => {
                const ultimateSources = getUltimateColumnSources(nodeId, col.name, currentParsedData);
                if (ultimateSources.length > 0) {
                    ultimateSources.forEach((src) => {
                        html += `
                            <tr>
                                <td><strong>${col.name}</strong></td>
                                <td style="color: #003366; font-weight: bold;">${src.table}</td>
                                <td style="font-family: monospace;">${src.column}</td>
                                <td style="font-family: monospace; color: #004B87;">${src.type}</td>
                            </tr>
                        `;
                    });
                } else {
                    html += `
                        <tr>
                            <td><strong>${col.name}</strong></td>
                            <td colspan="3" style="color: #64748B; font-style: italic;">Computed expression or untraced origin</td>
                        </tr>
                    `;
                }
            });
            html += `</tbody></table>`;
        } else {
            html += `<p style="padding: 10px; color: #666; font-size: 11px; background: #FFF; border: 1px solid #CCC;">No columns extracted to trace lineage.</p>`;
        }
    }

    if (currentParsedData && currentParsedData.joins) {
        const internalJoins = currentParsedData.joins.filter(j => j.blockOwner === nodeId);
        const downstreamJoins = currentParsedData.joins.filter(j => (j.source === nodeId || j.target === nodeId) && j.blockOwner !== nodeId);

        if (internalJoins.length > 0) {
            html += `
                <div class="inspector-section-title">Internal Joins Defined Inside ${entity.type === 'cte' ? 'This CTE' : (entity.type === 'output' ? 'This Query Output' : 'This Table')}</div>
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>Join Type</th>
                            <th>Partner Entity</th>
                            <th>ON Condition</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            internalJoins.forEach(j => {
                let partner = (j.source === nodeId || j.blockOwner === nodeId && j.target !== nodeId) ? j.target : j.source;
                if (j.source !== nodeId && j.target !== nodeId) partner = `${j.source} + ${j.target}`;
                html += `
                    <tr>
                        <td><strong style="color: #003366;">${j.joinType}</strong></td>
                        <td><strong>${partner}</strong></td>
                        <td style="font-family: monospace; font-size: 11px;">${j.condition}</td>
                    </tr>
                `;
            });
            html += `</tbody></table>`;
        }

        if (downstreamJoins.length > 0) {
            html += `
                <div class="inspector-section-title">Downstream Joins Referencing ${nodeId}</div>
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>Join Type</th>
                            <th>Partner Entity</th>
                            <th>Joined In Block</th>
                            <th>ON Condition</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            downstreamJoins.forEach(j => {
                let partner = j.source === nodeId ? j.target : j.source;
                html += `
                    <tr>
                        <td><strong style="color: #C2410C;">${j.joinType}</strong></td>
                        <td><strong>${partner}</strong></td>
                        <td><span style="background: #FEF3C7; color: #92400E; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: bold;">${j.blockOwner || 'main_query'}</span></td>
                        <td style="font-family: monospace; font-size: 11px;">${j.condition}</td>
                    </tr>
                `;
            });
            html += `</tbody></table>`;
        }
    }

    if (entity.sql) {
        html += `
            <div class="inspector-section-title">Query Definition</div>
            <pre class="sql-snippet-box">${entity.sql}</pre>
        `;
    }

    inspector.innerHTML = html;

    const picker = document.getElementById('inspector-color-picker');
    const btnResetColor = document.getElementById('btn-reset-entity-color');
    if (picker) {
        picker.addEventListener('input', (evt) => {
            entityCustomColors[nodeId] = evt.target.value;
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }
    if (btnResetColor) {
        btnResetColor.addEventListener('click', () => {
            delete entityCustomColors[nodeId];
            if (picker) picker.value = getEntityColor(nodeId, currentParsedData);
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }
}

function populateEdgeInspector(edgeData) {
    const inspector = document.getElementById('inspector-content');
    if (!inspector || !edgeData) return;

    if (edgeData.edgeType === 'join' && edgeData.joinDetails) {
        const j = edgeData.joinDetails;
        inspector.innerHTML = `
            <div class="inspector-section-title" style="border-left-color: #004B87;">
                JOIN DETAILS: ${j.joinType}
            </div>
            <table class="bom-table">
                <tbody>
                    <tr><th style="width: 35%;">Join Type</th><td><strong style="color: #004B87;">${j.joinType}</strong></td></tr>
                    <tr><th>Left Table</th><td><strong>${j.source}</strong></td></tr>
                    <tr><th>Right Table</th><td><strong>${j.target}</strong></td></tr>
                    <tr><th>Query Block</th><td>${j.blockOwner}</td></tr>
                </tbody>
            </table>
            <div class="inspector-section-title">ON Condition</div>
            <pre class="sql-snippet-box" style="font-size: 13px; color: #003366; font-weight: bold;">${j.condition}</pre>
        `;
    } else {
        inspector.innerHTML = `
            <div class="inspector-section-title" style="border-left-color: #006644;">
                DATA FLOW CONNECTION
            </div>
            <table class="bom-table">
                <tbody>
                    <tr><th style="width: 35%;">Flow Type</th><td><strong>${edgeData.label}</strong></td></tr>
                    <tr><th>Source</th><td>${edgeData.source}</td></tr>
                    <tr><th>Target</th><td>${edgeData.target}</td></tr>
                </tbody>
            </table>
        `;
    }
}

// ============================================================================
// 5. DDL ATTACHMENT MODAL CONTROLLER
// ============================================================================

let currentModalTableName = null;

function openDDLModal(tableName, currentRawDDL) {
    currentModalTableName = tableName;
    const modal = document.getElementById('ddl-modal');
    const title = document.getElementById('ddl-modal-title');
    const textarea = document.getElementById('ddl-modal-textarea');
    const errorBox = document.getElementById('ddl-modal-error');

    if (!modal || !title || !textarea || !errorBox) return;

    title.textContent = `Attach CREATE TABLE Script: ${tableName.toUpperCase()}`;
    if (currentRawDDL && currentRawDDL.trim()) {
        textarea.value = currentRawDDL.trim();
    } else {
        textarea.value = `CREATE TABLE ${tableName} (\n    \n);`;
    }
    errorBox.style.display = 'none';
    errorBox.textContent = '';

    modal.style.display = 'flex';
    textarea.focus();
}

function closeDDLModal() {
    const modal = document.getElementById('ddl-modal');
    if (modal) modal.style.display = 'none';
    currentModalTableName = null;
}

function submitDDLModal() {
    if (!currentModalTableName) return;
    const textarea = document.getElementById('ddl-modal-textarea');
    const errorBox = document.getElementById('ddl-modal-error');
    if (!textarea || !errorBox) return;

    const inputDDL = textarea.value.trim();
    if (!inputDDL) {
        errorBox.textContent = 'Error: Please enter a valid CREATE TABLE statement.';
        errorBox.style.display = 'block';
        return;
    }

    const parsedNew = SQLMindMapParser.parseDDL(inputDDL);
    const targetKey = currentModalTableName.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
    const parsedSchema = parsedNew[targetKey] || Object.values(parsedNew)[0];

    if (!parsedSchema || !parsedSchema.columns || parsedSchema.columns.length === 0) {
        errorBox.textContent = `Error: Could not parse columns from your script for table '${currentModalTableName}'. Ensure it follows standard syntax: CREATE TABLE ${currentModalTableName} (col_name DATA_TYPE, ...);`;
        errorBox.style.display = 'block';
        return;
    }

    if (parsedSchema.name.toLowerCase() !== targetKey && parsedSchema.name.toLowerCase().split('.').pop() !== targetKey) {
        errorBox.textContent = `Error: The script defines table '${parsedSchema.name}', but you double-clicked table '${currentModalTableName}'. Please name the table '${currentModalTableName}'.`;
        errorBox.style.display = 'block';
        return;
    }

    const sqlText = document.getElementById('sql-input') ? document.getElementById('sql-input').value : '';
    const requiredCols = SQLMindMapParser.extractQueryColumnsForTable(sqlText, currentModalTableName, currentParsedData);
    const definedColNames = new Set(parsedSchema.columns.map(c => c.name.toLowerCase()));

    const missingCols = [];
    requiredCols.forEach(reqCol => {
        if (!definedColNames.has(reqCol)) {
            missingCols.push(reqCol);
        }
    });

    if (missingCols.length > 0) {
        errorBox.textContent = `⚠️ Column Mismatch Error: The CREATE TABLE script does not align with the columns defined/referenced by your SQL query for table '${currentModalTableName}'. Missing required column(s): ${missingCols.map(c => `'${c}'`).join(', ')}.`;
        errorBox.style.display = 'block';
        return;
    }

    const ddlInput = document.getElementById('ddl-input');
    if (ddlInput) {
        let currentDDLText = ddlInput.value;
        const oldSchemaMap = SQLMindMapParser.parseDDL(currentDDLText);
        const oldSchema = oldSchemaMap[targetKey];
        if (oldSchema && oldSchema.rawDDL) {
            currentDDLText = currentDDLText.replace(oldSchema.rawDDL, inputDDL);
            ddlInput.value = currentDDLText;
        } else {
            ddlInput.value = (currentDDLText.trim() ? currentDDLText.trim() + '\n\n' : '') + inputDDL;
        }
    }

    addDiagnosticLog('success', `Attached CREATE TABLE script for "${currentModalTableName}" (${parsedSchema.columns.length} columns verified against query).`);
    closeDDLModal();

    const btnParse = document.getElementById('btn-parse-sql');
    if (btnParse) btnParse.click();
}

// ============================================================================
// 6. EVENT LISTENERS
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
    let lastParsedDDLText = '';
    const tabs = document.querySelectorAll('.bom-tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.bom-tab-content').forEach(c => c.classList.remove('active'));
            
            tab.classList.add('active');
            const targetId = tab.getAttribute('data-tab');
            const targetEl = document.getElementById(targetId);
            if (targetEl) targetEl.classList.add('active');

            if (targetId === 'view-tab-svg' || targetId === 'tab-sql') {
                const ddlVal = document.getElementById('ddl-input') ? document.getElementById('ddl-input').value : '';
                const sqlVal = document.getElementById('sql-input') ? document.getElementById('sql-input').value.trim() : '';
                if (sqlVal && currentParsedData && ddlVal !== lastParsedDDLText) {
                    lastParsedDDLText = ddlVal;
                    runEngineSafe('svg');
                }
            }
        });
    });

    const ddlBoxEl = document.getElementById('ddl-input');
    if (ddlBoxEl) {
        ddlBoxEl.addEventListener('change', () => {
            const sqlVal = document.getElementById('sql-input') ? document.getElementById('sql-input').value.trim() : '';
            if (sqlVal && currentParsedData) {
                lastParsedDDLText = ddlBoxEl.value;
                runEngineSafe('svg');
            }
        });
    }

    function runEngineSafe(enginePref = null) {
        try {
            const logBox = document.getElementById('diagnostic-log');
            if (logBox) logBox.innerHTML = '';
            diagnosticLogsHistory = [];
            addDiagnosticLog('info', 'Starting SQL Mind Map execution...');

            const ddlEl = document.getElementById('ddl-input');
            const sqlEl = document.getElementById('sql-input');
            const ddlText = ddlEl ? ddlEl.value : '';
            const sqlText = sqlEl ? sqlEl.value : '';
            lastParsedDDLText = ddlText;

            const ddlSchemas = SQLMindMapParser.parseDDL(ddlText);
            const parsedData = SQLMindMapParser.parseSQL(sqlText, ddlSchemas);

            renderMindMap(parsedData, enginePref);
        } catch (err) {
            console.error('Execution failure caught:', err);
            addDiagnosticLog('error', `CRITICAL EXECUTION ERROR: ${err.message || err.toString()}`, err);
        }
    }

    const exampleSelect = document.getElementById('example-select');
    if (exampleSelect) {
        exampleSelect.addEventListener('change', (evt) => {
            const val = evt.target.value;
            if (val === 'bom') {
                document.getElementById('ddl-input').value = BOM_EXAMPLE_DDL.trim();
                document.getElementById('sql-input').value = BOM_EXAMPLE_SQL.trim();
            } else if (val === 'ecom') {
                document.getElementById('ddl-input').value = ECOM_EXAMPLE_DDL.trim();
                document.getElementById('sql-input').value = ECOM_EXAMPLE_SQL.trim();
            } else if (val === 'redundancy') {
                document.getElementById('ddl-input').value = REDUNDANCY_TEST_DDL.trim();
                document.getElementById('sql-input').value = REDUNDANCY_TEST_SQL.trim();
            }
            persistentNodePositions = {};
            entityCustomColors = {};
            hiddenNodeKeys.clear();
            updateHiddenNodesUI();
            runEngineSafe('svg');
        });
    }

    const btnParse = document.getElementById('btn-parse-sql');
    if (btnParse) btnParse.addEventListener('click', () => {
        persistentNodePositions = {};
        entityCustomColors = {};
        hiddenNodeKeys.clear();
        updateHiddenNodesUI();
        runEngineSafe('svg');
    });

    const btnResetHidden = document.getElementById('btn-reset-hidden');
    if (btnResetHidden) btnResetHidden.addEventListener('click', () => {
        hiddenNodeKeys.clear();
        addDiagnosticLog('info', 'Restored all hidden boxes.');
        if (currentParsedData) {
            renderNativeSVGCanvas(currentParsedData, true);
        }
        updateHiddenNodesUI();
    });

    const btnZoomIn = document.getElementById('btn-zoom-in');
    if (btnZoomIn) btnZoomIn.addEventListener('click', () => {
        currentCanvasZoom = Math.min(5.0, currentCanvasZoom * 1.25);
        updateViewportTransform();
    });

    const btnZoomOut = document.getElementById('btn-zoom-out');
    if (btnZoomOut) btnZoomOut.addEventListener('click', () => {
        currentCanvasZoom = Math.max(0.15, currentCanvasZoom * 0.8);
        updateViewportTransform();
    });

    const btnFit = document.getElementById('btn-fit-view');
    if (btnFit) btnFit.addEventListener('click', () => {
        currentCanvasZoom = 1.0;
        currentCanvasPanX = 0;
        currentCanvasPanY = 0;
        updateViewportTransform();
    });

    const btnCopyLogs = document.getElementById('btn-copy-logs');
    if (btnCopyLogs) btnCopyLogs.addEventListener('click', () => {
        const logText = diagnosticLogsHistory.map(e => {
            let t = `[${e.timestamp}] [${e.level.toUpperCase()}] ${e.msg}`;
            if (e.stack) t += `\n   STACK TRACE:\n${e.stack}`;
            return t;
        }).join('\n\n');
        navigator.clipboard.writeText(logText).then(() => {
            btnCopyLogs.textContent = '✔ Copied!';
            setTimeout(() => { btnCopyLogs.textContent = '📋 Copy Logs'; }, 2000);
        }).catch(() => {
            alert('Failed to copy logs. Check console or select logs directly.');
        });
    });

    const btnSaveConfig = document.getElementById('btn-save-config');
    if (btnSaveConfig) {
        btnSaveConfig.addEventListener('click', () => {
            const ddlEl = document.getElementById('ddl-input');
            const sqlEl = document.getElementById('sql-input');
            const selectEl = document.getElementById('example-select');

            const configData = {
                version: "1.0",
                savedAt: new Date().toISOString(),
                ddlText: ddlEl ? ddlEl.value : '',
                sqlText: sqlEl ? sqlEl.value : '',
                nodePositions: persistentNodePositions || {},
                customColors: entityCustomColors || {},
                hiddenNodes: Array.from(hiddenNodeKeys || []),
                spotlightEnabled: isSpotlightEnabled || false,
                cteJoinsVisible: showCteJoins || false,
                finalJoinsVisible: showFinalJoins || false,
                selectedExample: selectEl ? selectEl.value : ''
            };

            const jsonStr = JSON.stringify(configData, null, 2);
            const blob = new Blob([jsonStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStr = new Date().toISOString().slice(0, 10);
            a.href = url;
            a.download = `sql_mind_map_session_${dateStr}.mindmap.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            addDiagnosticLog('info', `Saved configuration to file sql_mind_map_session_${dateStr}.mindmap.json`);
        });
    }

    const btnImportConfig = document.getElementById('btn-import-config');
    const fileImportConfig = document.getElementById('file-import-config');
    if (btnImportConfig && fileImportConfig) {
        btnImportConfig.addEventListener('click', () => {
            fileImportConfig.click();
        });

        fileImportConfig.addEventListener('change', (evt) => {
            const file = evt.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const data = JSON.parse(e.target.result);
                    const ddlEl = document.getElementById('ddl-input');
                    const sqlEl = document.getElementById('sql-input');
                    const selectEl = document.getElementById('example-select');

                    if (ddlEl && data.ddlText !== undefined) ddlEl.value = data.ddlText;
                    if (sqlEl && data.sqlText !== undefined) sqlEl.value = data.sqlText;
                    if (selectEl && data.selectedExample !== undefined) selectEl.value = data.selectedExample;

                    persistentNodePositions = data.nodePositions || {};
                    entityCustomColors = data.customColors || {};
                    hiddenNodeKeys.clear();
                    if (Array.isArray(data.hiddenNodes)) {
                        data.hiddenNodes.forEach(k => hiddenNodeKeys.add(k));
                    }
                    updateHiddenNodesUI();

                    if (data.spotlightEnabled !== undefined) {
                        isSpotlightEnabled = data.spotlightEnabled;
                        const spotlightStatusEl = document.getElementById('spotlight-status');
                        const btnToggleSpot = document.getElementById('btn-toggle-spotlight');
                        if (isSpotlightEnabled) {
                            if (spotlightStatusEl) {
                                spotlightStatusEl.textContent = 'ON';
                                spotlightStatusEl.style.color = '#006644';
                            }
                            if (btnToggleSpot) {
                                btnToggleSpot.style.background = '#ECFDF5';
                                btnToggleSpot.style.borderColor = '#10B981';
                            }
                        } else {
                            if (spotlightStatusEl) {
                                spotlightStatusEl.textContent = 'OFF';
                                spotlightStatusEl.style.color = '#64748B';
                            }
                            if (btnToggleSpot) {
                                btnToggleSpot.style.background = '#F8FAFC';
                                btnToggleSpot.style.borderColor = '#CBD5E1';
                            }
                        }
                    }

                    if (data.cteJoinsVisible !== undefined) {
                        showCteJoins = data.cteJoinsVisible;
                        const cteStatusEl = document.getElementById('cte-joins-status');
                        const btnToggleCte = document.getElementById('btn-toggle-cte-joins');
                        if (showCteJoins) {
                            if (cteStatusEl) {
                                cteStatusEl.textContent = 'ON';
                                cteStatusEl.style.color = '#15803D';
                            }
                            if (btnToggleCte) {
                                btnToggleCte.style.background = '#F0FDF4';
                                btnToggleCte.style.borderColor = '#BBF7D0';
                            }
                        } else {
                            if (cteStatusEl) {
                                cteStatusEl.textContent = 'OFF';
                                cteStatusEl.style.color = '#64748B';
                            }
                            if (btnToggleCte) {
                                btnToggleCte.style.background = '#F8FAFC';
                                btnToggleCte.style.borderColor = '#CBD5E1';
                            }
                        }
                    }

                    if (data.finalJoinsVisible !== undefined) {
                        showFinalJoins = data.finalJoinsVisible;
                        const finalStatusEl = document.getElementById('final-joins-status');
                        const btnToggleFinal = document.getElementById('btn-toggle-final-joins');
                        if (showFinalJoins) {
                            if (finalStatusEl) {
                                finalStatusEl.textContent = 'ON';
                                finalStatusEl.style.color = '#C2410C';
                            }
                            if (btnToggleFinal) {
                                btnToggleFinal.style.background = '#FFF7ED';
                                btnToggleFinal.style.borderColor = '#FED7AA';
                            }
                        } else {
                            if (finalStatusEl) {
                                finalStatusEl.textContent = 'OFF';
                                finalStatusEl.style.color = '#64748B';
                            }
                            if (btnToggleFinal) {
                                btnToggleFinal.style.background = '#F8FAFC';
                                btnToggleFinal.style.borderColor = '#CBD5E1';
                            }
                        }
                    }

                    runEngineSafe('svg');
                    addDiagnosticLog('info', `Successfully imported configuration file: ${file.name}`);
                } catch (err) {
                    addDiagnosticLog('error', `Failed to parse imported configuration file: ${err.message}`, err);
                    alert('Invalid configuration file format.');
                }
            };
            reader.readAsText(file);
            fileImportConfig.value = '';
        });
    }

    const btnClear = document.getElementById('btn-clear-all');
    if (btnClear) btnClear.addEventListener('click', () => {
        document.getElementById('ddl-input').value = '';
        document.getElementById('sql-input').value = '';
        const selectEl = document.getElementById('example-select');
        if (selectEl) selectEl.value = '';
        persistentNodePositions = {};
        entityCustomColors = {};
        hiddenNodeKeys.clear();
        updateHiddenNodesUI();
        if (cyInstance != null) { try { cyInstance.destroy(); } catch(e){} cyInstance = null; }
        const cyContainer = document.getElementById('cy-canvas');
        if (cyContainer) cyContainer.innerHTML = '';
        const emptyState = document.getElementById('canvas-empty-state');
        if (emptyState) emptyState.style.display = 'flex';
        const inspectorBox = document.getElementById('inspector-content');
        if (inspectorBox) {
            inspectorBox.innerHTML = `
                <div class="inspector-placeholder">
                    <p>Click any <strong>Table Node</strong>, <strong>CTE Node</strong>, or <strong>Join Arrow</strong> on the diagram to inspect its columns, join conditions, and SQL definitions.</p>
                </div>
            `;
        }
        if (document.getElementById('stat-tables')) document.getElementById('stat-tables').textContent = '0';
        if (document.getElementById('stat-ctes')) document.getElementById('stat-ctes').textContent = '0';
        if (document.getElementById('stat-joins')) document.getElementById('stat-joins').textContent = '0';
        if (document.getElementById('stat-cols')) document.getElementById('stat-cols').textContent = '0';
        const logBox = document.getElementById('diagnostic-log');
        if (logBox) logBox.innerHTML = '<div class="log-line info">Inputs cleared. Paste your SQL scripts and run parser.</div>';
    });

    // DDL Modal Events
    const btnCloseModal = document.getElementById('btn-close-ddl-modal');
    if (btnCloseModal) btnCloseModal.addEventListener('click', closeDDLModal);

    const btnCancelModal = document.getElementById('btn-cancel-ddl-modal');
    if (btnCancelModal) btnCancelModal.addEventListener('click', closeDDLModal);

    const btnSubmitModal = document.getElementById('btn-submit-ddl-modal');
    if (btnSubmitModal) btnSubmitModal.addEventListener('click', submitDDLModal);

    const ddlModal = document.getElementById('ddl-modal');
    if (ddlModal) {
        ddlModal.addEventListener('click', (evt) => {
            if (evt.target === ddlModal) closeDDLModal();
        });
    }

    // Legend & Shortcuts Modal Events
    const legendModal = document.getElementById('legend-modal');
    const btnOpenLegend = document.getElementById('btn-open-legend-modal');
    const btnCloseLegend = document.getElementById('btn-close-legend-modal');
    const btnOkLegend = document.getElementById('btn-ok-legend-modal');

    if (btnOpenLegend) {
        btnOpenLegend.addEventListener('click', () => {
            if (legendModal) legendModal.style.display = 'flex';
        });
    }
    const closeLegend = () => {
        if (legendModal) legendModal.style.display = 'none';
    };
    if (btnCloseLegend) btnCloseLegend.addEventListener('click', closeLegend);
    if (btnOkLegend) btnOkLegend.addEventListener('click', closeLegend);
    if (legendModal) {
        legendModal.addEventListener('click', (evt) => {
            if (evt.target === legendModal) closeLegend();
        });
    }

    // ============================================================================
    // AUTOMATED OPTIMIZATION ENGINE & MODAL CONTROLS
    // ============================================================================
    const SQLMindMapOptimizer = {
        optimize(sqlText, parsedData, tier) {
            if (!sqlText || !parsedData) return { query: sqlText || '', changes: 0 };

            let lines = sqlText.split('\n');
            let changesCount = 0;

            if (tier === 1) {
                // Tier 1: Column Pruning — Dynamically detect CTE columns never referenced downstream
                // Build a set of all columns actually consumed downstream from each CTE
                const consumedFromCTE = {}; // cteName -> Set of column names consumed downstream
                Object.keys(parsedData.tables).forEach(tKey => { consumedFromCTE[tKey] = new Set(); });

                // Check downstream entities' columns for srcCol/srcTable references back to each CTE
                Object.entries(parsedData.tables).forEach(([entityKey, entity]) => {
                    if (!entity.columns) return;
                    entity.columns.forEach(col => {
                        // Check srcTable (direct reference)
                        if (col.srcTable && consumedFromCTE[col.srcTable] && col.srcCol) {
                            consumedFromCTE[col.srcTable].add(col.srcCol.toLowerCase());
                        }
                        // Check srcTables array (multiple sources, e.g. UNION)
                        if (col.srcTables && col.srcTables.length > 0 && col.srcCol) {
                            col.srcTables.forEach(st => {
                                if (consumedFromCTE[st]) {
                                    consumedFromCTE[st].add(col.srcCol.toLowerCase());
                                }
                            });
                        }
                        // Check unionSources
                        if (col.unionSources && col.unionSources.length > 0) {
                            col.unionSources.forEach(us => {
                                if (us.tblPrefix) {
                                    const mapped = parsedData.aliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
                                    if (consumedFromCTE[mapped] && us.srcCol) {
                                        consumedFromCTE[mapped].add(us.srcCol.toLowerCase());
                                    }
                                }
                            });
                        }
                    });
                });

                // Also check join conditions for column references
                parsedData.joins.forEach(j => {
                    if (j.condition && j.condition !== 'Cross / Natural Join') {
                        const condParts = j.condition.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/g);
                        if (condParts) {
                            condParts.forEach(part => {
                                const m = part.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
                                if (m) {
                                    const t1 = parsedData.aliasMap[m[1].toLowerCase()] || m[1].toLowerCase();
                                    const c1 = m[2].toLowerCase();
                                    const t2 = parsedData.aliasMap[m[3].toLowerCase()] || m[3].toLowerCase();
                                    const c2 = m[4].toLowerCase();
                                    if (consumedFromCTE[t1]) consumedFromCTE[t1].add(c1);
                                    if (consumedFromCTE[t2]) consumedFromCTE[t2].add(c2);
                                }
                            });
                        }
                    }
                });

                // Identify CTE columns that are never consumed
                const unusedCols = new Set();
                Object.entries(parsedData.tables).forEach(([tKey, tbl]) => {
                    if (tbl.type === 'cte' && tbl.columns) {
                        tbl.columns.forEach(col => {
                            const colLower = col.name.toLowerCase();
                            if (!consumedFromCTE[tKey] || !consumedFromCTE[tKey].has(colLower)) {
                                unusedCols.add(`${tKey}.${colLower}`);
                            }
                        });
                    }
                });

                if (unusedCols.size > 0) {
                    let currentCte = null;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        const trimmed = line.trim();
                        if (trimmed.startsWith('--') || trimmed.startsWith('/*')) continue;

                        const cteMatch = trimmed.match(/^([a-zA-Z0-9_]+)\s+AS\s*\(/i);
                        if (cteMatch) {
                            currentCte = cteMatch[1].toLowerCase();
                        }

                        if (currentCte && parsedData.tables[currentCte] && parsedData.tables[currentCte].type === 'cte') {
                            parsedData.tables[currentCte].columns.forEach(col => {
                                if (unusedCols.has(`${currentCte}.${col.name.toLowerCase()}`)) {
                                    const regex = new RegExp(`(^|[,\\s])(?:[a-zA-Z0-9_]+\\.)?${col.name}\\b(?:\\s+AS\\s+[a-zA-Z0-9_]+)?(?:\\s*,)?$`, 'i');
                                    if (regex.test(trimmed) && !trimmed.includes('SELECT ') && !trimmed.includes('\u26a0\ufe0f TIER 1 PRUNED')) {
                                        lines[i] = `-- ${line} -- [\u26a0\ufe0f TIER 1 PRUNED: Column '${col.name}' not referenced by any downstream CTE or final query]`;
                                        changesCount++;
                                    }
                                }
                            });
                        }
                        if (trimmed.startsWith(')') && (trimmed === '),' || trimmed === ')' || trimmed.startsWith(') SELECT'))) {
                            currentCte = null;
                        }
                    }

                    // Clean up trailing commas before FROM if last column was commented out
                    for (let i = 1; i < lines.length; i++) {
                        if (lines[i].trim().toUpperCase().startsWith('FROM ')) {
                            let j = i - 1;
                            while (j >= 0 && (lines[j].trim().startsWith('--') || lines[j].trim() === '')) {
                                j--;
                            }
                            if (j >= 0 && lines[j].trim().endsWith(',')) {
                                lines[j] = lines[j].replace(/,\s*$/, '');
                            }
                        }
                    }
                }
            } else if (tier === 2) {
                // Tier 2: Dynamic Scan Consolidation — Detect duplicate base table scans across CTEs
                // Build map: base table -> list of CTE blocks that scan it directly
                const baseTableScanners = {}; // baseTable -> [{ cte, alias }]
                Object.entries(parsedData.tables).forEach(([tKey, tbl]) => {
                    if (tbl.type !== 'cte') return;
                    const deps = parsedData.flows.filter(f => f.target === tKey).map(f => f.source);
                    deps.forEach(dep => {
                        const depEntity = parsedData.tables[dep];
                        if (depEntity && depEntity.type === 'table') {
                            if (!baseTableScanners[dep]) baseTableScanners[dep] = [];
                            baseTableScanners[dep].push({ cte: tKey });
                        }
                    });
                });

                // Check final output for base tables scanned directly there too
                const finalDeps = parsedData.flows.filter(f => f.target === 'main_query_output').map(f => f.source);
                finalDeps.forEach(dep => {
                    const depEntity = parsedData.tables[dep];
                    if (depEntity && depEntity.type === 'table') {
                        if (!baseTableScanners[dep]) baseTableScanners[dep] = [];
                        baseTableScanners[dep].push({ cte: 'main_query_output' });
                    }
                });

                // Flag duplicate scans on the SQL lines where FROM/JOIN references the redundant base table
                const duplicateScans = {};
                Object.entries(baseTableScanners).forEach(([baseTbl, scanners]) => {
                    if (scanners.length > 1) {
                        duplicateScans[baseTbl] = scanners;
                    }
                });

                // Also detect redundant joins: a CTE joins a base table only to retrieve columns already available
                const redundantJoins = [];
                parsedData.joins.forEach(j => {
                    if (j.blockOwner && j.blockOwner !== 'main_query_output') {
                        const ownerCTE = parsedData.tables[j.blockOwner];
                        if (ownerCTE && ownerCTE.type === 'cte') {
                            const joinedTable = parsedData.tables[j.target] || parsedData.tables[j.source];
                            const joinedKey = parsedData.tables[j.target] ? j.target : j.source;
                            if (joinedTable && joinedTable.type === 'table') {
                                // Check if any CTE output column actually comes from the joined table
                                const usesJoinedTableCols = (ownerCTE.columns || []).some(col => {
                                    return (col.srcTable === joinedKey) ||
                                           (col.srcTables && col.srcTables.includes(joinedKey));
                                });
                                if (!usesJoinedTableCols) {
                                    redundantJoins.push({
                                        joinedTable: joinedKey,
                                        ownerCTE: j.blockOwner,
                                        condition: j.condition,
                                        joinType: j.joinType
                                    });
                                }
                            }
                        }
                    }
                });

                // Annotate SQL lines for duplicate scans
                Object.entries(duplicateScans).forEach(([baseTbl, scanners]) => {
                    const scannerNames = scanners.map(s => s.cte === 'main_query_output' ? 'Final Query' : s.cte).join(', ');
                    for (let i = 0; i < lines.length; i++) {
                        const trimmed = lines[i].trim();
                        if (trimmed.startsWith('--') || trimmed.includes('\u26a0\ufe0f TIER 2')) continue;
                        const fromJoinPattern = new RegExp(`\\b(?:FROM|JOIN)\\s+(?:[\\w.]*\\.)?${baseTbl}\\b`, 'i');
                        if (fromJoinPattern.test(trimmed)) {
                            lines[i] = `${lines[i]} -- [\u26a0\ufe0f TIER 2 REDUNDANCY: '${baseTbl}' scanned in ${scanners.length} blocks (${scannerNames}); consider consolidating into a single CTE]`;
                            changesCount++;
                        }
                    }
                });

                // Annotate SQL lines for redundant joins
                redundantJoins.forEach(rj => {
                    for (let i = 0; i < lines.length; i++) {
                        const trimmed = lines[i].trim();
                        if (trimmed.startsWith('--') || trimmed.includes('\u26a0\ufe0f TIER 2')) continue;
                        const joinPattern = new RegExp(`\\bJOIN\\s+(?:[\\w.]*\\.)?${rj.joinedTable}\\b`, 'i');
                        if (joinPattern.test(trimmed)) {
                            // Verify we're inside the correct CTE block context
                            let inCorrectBlock = false;
                            for (let k = i - 1; k >= 0; k--) {
                                const prev = lines[k].trim();
                                const blockMatch = prev.match(/^([a-zA-Z0-9_]+)\s+AS\s*\(/i);
                                if (blockMatch && blockMatch[1].toLowerCase() === rj.ownerCTE) {
                                    inCorrectBlock = true;
                                    break;
                                }
                                if (prev.startsWith(')') && (prev === '),' || prev === ')')) break;
                            }
                            if (inCorrectBlock) {
                                lines[i] = `${lines[i]} -- [\u26a0\ufe0f TIER 2 REDUNDANCY: JOIN to '${rj.joinedTable}' in CTE '${rj.ownerCTE}' — no output columns from this table are used; join may be removable]`;
                                changesCount++;
                            }
                        }
                    }
                });

                if (changesCount === 0) {
                    changesCount = 1;
                    lines.unshift("-- [TIER 2 AUDIT: Scan Consolidation Check Completed \u2014 No duplicate overlapping CTE table scans detected]");
                }
            } else if (tier === 3) {
                // Tier 3: Dynamic Diamond/Loop Join Detection
                // Check if any base table joined in the final output is already transitively reachable through upstream CTEs

                // Build transitive reachability: for each CTE/output, what base tables are already available upstream?
                const getTransitiveBaseTables = (entityKey, visited = new Set()) => {
                    if (visited.has(entityKey)) return new Set();
                    visited.add(entityKey);

                    const entity = parsedData.tables[entityKey];
                    if (!entity) return new Set();
                    if (entity.type === 'table') return new Set([entityKey]);

                    const baseTables = new Set();
                    const upstreamKeys = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
                    upstreamKeys.forEach(upKey => {
                        const upBases = getTransitiveBaseTables(upKey, new Set(visited));
                        upBases.forEach(b => baseTables.add(b));
                    });
                    return baseTables;
                };

                // Get all base tables already reachable through CTEs joined in final query
                const upstreamBaseTables = new Set();
                const finalUpstream = parsedData.flows
                    .filter(f => f.target === 'main_query_output')
                    .map(f => f.source)
                    .filter(s => parsedData.tables[s] && parsedData.tables[s].type === 'cte');

                finalUpstream.forEach(cteKey => {
                    const bases = getTransitiveBaseTables(cteKey);
                    bases.forEach(b => upstreamBaseTables.add(b));
                });

                // Check if final output directly joins any base table already in upstream
                const finalDirectBaseTables = parsedData.flows
                    .filter(f => f.target === 'main_query_output')
                    .map(f => f.source)
                    .filter(s => parsedData.tables[s] && parsedData.tables[s].type === 'table');

                const diamondTables = finalDirectBaseTables.filter(bt => upstreamBaseTables.has(bt));

                // Also check joins where blockOwner is main_query_output and both source/target are already reachable
                const finalJoinDiamonds = [];
                parsedData.joins
                    .filter(j => j.blockOwner === 'main_query_output')
                    .forEach(j => {
                        const srcEntity = parsedData.tables[j.source];
                        const tgtEntity = parsedData.tables[j.target];
                        if (srcEntity && srcEntity.type === 'table' && upstreamBaseTables.has(j.source)) {
                            finalJoinDiamonds.push({ table: j.source, joinType: j.joinType, condition: j.condition });
                        }
                        if (tgtEntity && tgtEntity.type === 'table' && upstreamBaseTables.has(j.target)) {
                            finalJoinDiamonds.push({ table: j.target, joinType: j.joinType, condition: j.condition });
                        }
                    });

                // Annotate SQL lines
                const flaggedDiamonds = new Set();
                [...diamondTables.map(t => ({ table: t })), ...finalJoinDiamonds].forEach(d => {
                    if (flaggedDiamonds.has(d.table)) return;
                    const upstreamCTEs = finalUpstream.filter(cte => {
                        const bases = getTransitiveBaseTables(cte);
                        return bases.has(d.table);
                    });
                    const viaText = upstreamCTEs.length > 0 ? `already joined upstream via CTE(s): ${upstreamCTEs.join(', ')}` : 'already available upstream';

                    for (let i = 0; i < lines.length; i++) {
                        const trimmed = lines[i].trim();
                        if (trimmed.startsWith('--') || trimmed.includes('\u26a0\ufe0f TIER 3')) continue;
                        const joinPattern = new RegExp(`\\bJOIN\\s+(?:[\\w.]*\\.)?${d.table}\\b`, 'i');
                        if (joinPattern.test(trimmed)) {
                            // Verify we're in the final SELECT block (not inside a CTE)
                            let inFinalBlock = true;
                            for (let k = i - 1; k >= 0; k--) {
                                const prev = lines[k].trim();
                                if (prev.match(/^([a-zA-Z0-9_]+)\s+AS\s*\(/i)) {
                                    inFinalBlock = false;
                                    break;
                                }
                                if (prev === ')' || prev === '),') {
                                    inFinalBlock = true;
                                    break;
                                }
                            }
                            if (inFinalBlock) {
                                lines[i] = `${lines[i]} -- [\u26a0\ufe0f TIER 3 REDUNDANCY: Diamond/loop join — '${d.table}' is ${viaText}]`;
                                changesCount++;
                                flaggedDiamonds.add(d.table);
                            }
                        }
                    }
                });

                if (changesCount === 0) {
                    changesCount = 1;
                    lines.unshift("-- [TIER 3 AUDIT: Diamond Join Check Completed \u2014 No cyclic base table re-joins found in final SELECT block]");
                }
            }

            return { query: lines.join('\n'), changes: changesCount };
        }
    };

    const optimizeModal = document.getElementById('optimize-modal');
    const btnOpenOptimize = document.getElementById('btn-open-optimize-modal');
    const btnCloseOptimize = document.getElementById('btn-close-optimize-modal');
    const btnCancelOptimize = document.getElementById('btn-cancel-optimize-modal');
    const btnCopyOptQuery = document.getElementById('btn-copy-opt-query');
    const btnApplyOptQuery = document.getElementById('btn-apply-opt-query');
    let currentOptTier = 1;
    let cachedOptQueries = { 1: '', 2: '', 3: '' };

    function updateOptModalView(tier) {
        currentOptTier = tier;
        document.querySelectorAll('.opt-tier-card').forEach(c => {
            if (parseInt(c.getAttribute('data-tier')) === tier) {
                c.classList.add('active');
                const badge = c.querySelector('.opt-badge');
                if (badge) badge.classList.add('active-badge');
            } else {
                c.classList.remove('active');
                const badge = c.querySelector('.opt-badge');
                if (badge) badge.classList.remove('active-badge');
            }
        });

        const headerText = document.getElementById('opt-query-header-text');
        const outputArea = document.getElementById('opt-query-output');
        if (headerText) {
            headerText.textContent = `Generated Query (Tier ${tier}: ${tier === 1 ? 'Column Pruning' : (tier === 2 ? 'Scan Consolidation' : 'Diamond Joins')})`;
        }
        if (outputArea) {
            outputArea.value = cachedOptQueries[tier] || '';
        }
    }

    if (btnOpenOptimize) {
        btnOpenOptimize.addEventListener('click', () => {
            const sqlEl = document.getElementById('sql-input');
            const ddlEl = document.getElementById('ddl-input');
            const sqlText = sqlEl ? sqlEl.value : '';
            const ddlText = ddlEl ? ddlEl.value : '';

            let dataToOptimize = currentParsedData;
            if (!dataToOptimize || !dataToOptimize.tables || Object.keys(dataToOptimize.tables).length === 0) {
                const ddlSchemas = SQLMindMapParser.parseDDL(ddlText);
                dataToOptimize = SQLMindMapParser.parseSQL(sqlText, ddlSchemas);
            }

            const res1 = SQLMindMapOptimizer.optimize(sqlText, dataToOptimize, 1);
            const res2 = SQLMindMapOptimizer.optimize(sqlText, dataToOptimize, 2);
            const res3 = SQLMindMapOptimizer.optimize(sqlText, dataToOptimize, 3);

            cachedOptQueries[1] = res1.query;
            cachedOptQueries[2] = res2.query;
            cachedOptQueries[3] = res3.query;

            const badge1 = document.getElementById('badge-tier-1');
            const badge2 = document.getElementById('badge-tier-2');
            const badge3 = document.getElementById('badge-tier-3');
            if (badge1) badge1.textContent = `${res1.changes} Change${res1.changes === 1 ? '' : 's'}`;
            if (badge2) badge2.textContent = `${res2.changes} Change${res2.changes === 1 ? '' : 's'}`;
            if (badge3) badge3.textContent = `${res3.changes} Change${res3.changes === 1 ? '' : 's'}`;

            updateOptModalView(1);
            if (optimizeModal) optimizeModal.style.display = 'flex';
        });
    }

    const closeOptimizeModal = () => {
        if (optimizeModal) optimizeModal.style.display = 'none';
    };

    if (btnCloseOptimize) btnCloseOptimize.addEventListener('click', closeOptimizeModal);
    if (btnCancelOptimize) btnCancelOptimize.addEventListener('click', closeOptimizeModal);
    if (optimizeModal) {
        optimizeModal.addEventListener('click', (evt) => {
            if (evt.target === optimizeModal) closeOptimizeModal();
        });
    }

    document.querySelectorAll('.opt-tier-card').forEach(card => {
        card.addEventListener('click', () => {
            const t = parseInt(card.getAttribute('data-tier'));
            updateOptModalView(t);
        });
    });

    if (btnCopyOptQuery) {
        btnCopyOptQuery.addEventListener('click', () => {
            const outputArea = document.getElementById('opt-query-output');
            if (outputArea && navigator.clipboard) {
                navigator.clipboard.writeText(outputArea.value).then(() => {
                    const orig = btnCopyOptQuery.innerHTML;
                    btnCopyOptQuery.innerHTML = '✅ Copied to Clipboard!';
                    btnCopyOptQuery.style.background = '#DCFCE7';
                    btnCopyOptQuery.style.borderColor = '#16A34A';
                    setTimeout(() => {
                        btnCopyOptQuery.innerHTML = orig;
                        btnCopyOptQuery.style.background = '#F1F5F9';
                        btnCopyOptQuery.style.borderColor = '#94A3B8';
                    }, 2000);
                }).catch(err => {
                    outputArea.select();
                    document.execCommand('copy');
                });
            }
        });
    }

    if (btnApplyOptQuery) {
        btnApplyOptQuery.addEventListener('click', () => {
            const outputArea = document.getElementById('opt-query-output');
            const sqlEl = document.getElementById('sql-input');
            if (outputArea && sqlEl) {
                sqlEl.value = outputArea.value;
                closeOptimizeModal();
                runEngineSafe('svg');
                addDiagnosticLog('info', `Loaded Tier ${currentOptTier} optimized query into editor and rendered diagram.`);
            }
        });
    }

    // ============================================================================
    // TABLE SOURCES REPORT MODAL CONTROLS
    // ============================================================================
    const tableSourcesModal = document.getElementById('table-sources-modal');
    const btnOpenTableSources = document.getElementById('btn-open-table-sources');
    const btnCloseTableSources = document.getElementById('btn-close-table-sources');
    const btnCancelTableSources = document.getElementById('btn-cancel-table-sources');
    const btnCopyTableSources = document.getElementById('btn-copy-table-sources');
    const btnExportTableSourcesCSV = document.getElementById('btn-export-table-sources-csv');
    let cachedTableSourcesReport = null;

    const closeTableSourcesModal = () => {
        if (tableSourcesModal) tableSourcesModal.style.display = 'none';
    };

    if (btnOpenTableSources) {
        btnOpenTableSources.addEventListener('click', () => {
            const sqlEl = document.getElementById('sql-input');
            const ddlEl = document.getElementById('ddl-input');
            const sqlText = sqlEl ? sqlEl.value : '';
            const ddlText = ddlEl ? ddlEl.value : '';

            let dataForReport = currentParsedData;
            if (!dataForReport || !dataForReport.tables || Object.keys(dataForReport.tables).length === 0) {
                const ddlSchemas = SQLMindMapParser.parseDDL(ddlText);
                dataForReport = SQLMindMapParser.parseSQL(sqlText, ddlSchemas);
            }

            cachedTableSourcesReport = generateTableSourcesReport(dataForReport, sqlText);
            const reportHTML = renderTableSourcesReportHTML(cachedTableSourcesReport);

            const contentEl = document.getElementById('table-sources-report-content');
            if (contentEl) contentEl.innerHTML = reportHTML;

            if (tableSourcesModal) tableSourcesModal.style.display = 'flex';
            addDiagnosticLog('info', `Table Sources Report generated: ${cachedTableSourcesReport.summary.totalBaseTables} base tables analyzed.`);
        });
    }

    if (btnCloseTableSources) btnCloseTableSources.addEventListener('click', closeTableSourcesModal);
    if (btnCancelTableSources) btnCancelTableSources.addEventListener('click', closeTableSourcesModal);
    if (tableSourcesModal) {
        tableSourcesModal.addEventListener('click', (evt) => {
            if (evt.target === tableSourcesModal) closeTableSourcesModal();
        });
    }

    if (btnCopyTableSources) {
        btnCopyTableSources.addEventListener('click', () => {
            if (!cachedTableSourcesReport) return;
            const plainText = generateTableSourcesPlainText(cachedTableSourcesReport);
            if (navigator.clipboard) {
                navigator.clipboard.writeText(plainText).then(() => {
                    const orig = btnCopyTableSources.innerHTML;
                    btnCopyTableSources.innerHTML = '✅ Copied!';
                    btnCopyTableSources.style.background = '#DCFCE7';
                    btnCopyTableSources.style.borderColor = '#16A34A';
                    setTimeout(() => {
                        btnCopyTableSources.innerHTML = orig;
                        btnCopyTableSources.style.background = '#F1F5F9';
                        btnCopyTableSources.style.borderColor = '#94A3B8';
                    }, 2000);
                }).catch(() => {});
            }
        });
    }

    if (btnExportTableSourcesCSV) {
        btnExportTableSourcesCSV.addEventListener('click', () => {
            if (!cachedTableSourcesReport) return;
            const csvText = generateTableSourcesCSV(cachedTableSourcesReport);
            const blob = new Blob([csvText], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStr = new Date().toISOString().slice(0, 10);
            a.href = url;
            a.download = `table_sources_report_${dateStr}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            addDiagnosticLog('info', `Exported Table Sources Report as CSV.`);
        });
    }

    // Spotlight Mode Toggle Event
    const btnToggleSpotlight = document.getElementById('btn-toggle-spotlight');
    const spotlightStatusEl = document.getElementById('spotlight-status');
    if (btnToggleSpotlight) {
        btnToggleSpotlight.addEventListener('click', () => {
            isSpotlightEnabled = !isSpotlightEnabled;
            if (isSpotlightEnabled) {
                if (spotlightStatusEl) {
                    spotlightStatusEl.textContent = 'ON';
                    spotlightStatusEl.style.color = '#006644';
                }
                btnToggleSpotlight.style.background = '#ECFDF5';
                btnToggleSpotlight.style.borderColor = '#10B981';
                addDiagnosticLog('info', 'Spotlight Focus enabled. Hover over any node or arrow to isolate its downstream lineage.');
            } else {
                if (spotlightStatusEl) {
                    spotlightStatusEl.textContent = 'OFF';
                    spotlightStatusEl.style.color = '#64748B';
                }
                btnToggleSpotlight.style.background = '#F8FAFC';
                btnToggleSpotlight.style.borderColor = '#CBD5E1';
                addDiagnosticLog('info', 'Spotlight Focus disabled.');
                if (currentParsedData && currentEngine === 'svg') {
                    const deactivateFn = () => {
                        const allNodes = svg.querySelectorAll('.mindmap-node-group');
                        const allEdges = svg.querySelectorAll('.mindmap-edge-element');
                        allNodes.forEach(node => { node.style.opacity = '1.0'; node.style.filter = 'none'; });
                        allEdges.forEach(edge => { edge.style.opacity = '1.0'; edge.style.strokeWidth = (edge.getAttribute('data-orig-stroke-width') || 2) + 'px'; edge.style.filter = 'none'; });
                    };
                    deactivateFn();
                }
            }
        });
    }

    // CTE Joins Toggle Event
    const btnToggleCteJoins = document.getElementById('btn-toggle-cte-joins');
    const cteJoinsStatusEl = document.getElementById('cte-joins-status');
    if (btnToggleCteJoins) {
        btnToggleCteJoins.addEventListener('click', () => {
            showCteJoins = !showCteJoins;
            if (showCteJoins) {
                if (cteJoinsStatusEl) {
                    cteJoinsStatusEl.textContent = 'ON';
                    cteJoinsStatusEl.style.color = '#15803D';
                }
                btnToggleCteJoins.style.background = '#F0FDF4';
                btnToggleCteJoins.style.borderColor = '#BBF7D0';
            } else {
                if (cteJoinsStatusEl) {
                    cteJoinsStatusEl.textContent = 'OFF';
                    cteJoinsStatusEl.style.color = '#64748B';
                }
                btnToggleCteJoins.style.background = '#F8FAFC';
                btnToggleCteJoins.style.borderColor = '#CBD5E1';
            }
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }

    // Final Joins Toggle Event
    const btnToggleFinalJoins = document.getElementById('btn-toggle-final-joins');
    const finalJoinsStatusEl = document.getElementById('final-joins-status');
    if (btnToggleFinalJoins) {
        btnToggleFinalJoins.addEventListener('click', () => {
            showFinalJoins = !showFinalJoins;
            if (showFinalJoins) {
                if (finalJoinsStatusEl) {
                    finalJoinsStatusEl.textContent = 'ON';
                    finalJoinsStatusEl.style.color = '#C2410C';
                }
                btnToggleFinalJoins.style.background = '#FFF7ED';
                btnToggleFinalJoins.style.borderColor = '#FED7AA';
            } else {
                if (finalJoinsStatusEl) {
                    finalJoinsStatusEl.textContent = 'OFF';
                    finalJoinsStatusEl.style.color = '#64748B';
                }
                btnToggleFinalJoins.style.background = '#F8FAFC';
                btnToggleFinalJoins.style.borderColor = '#CBD5E1';
            }
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }

    // Panel Resizing Splitters (Left and Right)
    const splitterLeft = document.getElementById('splitter-left');
    const leftPanel = document.querySelector('.bom-left-panel');
    if (splitterLeft && leftPanel) {
        splitterLeft.addEventListener('mousedown', (e) => {
            e.preventDefault();
            splitterLeft.classList.add('dragging');
            const startX = e.clientX;
            const startWidth = leftPanel.getBoundingClientRect().width;

            const onMouseMove = (moveEvent) => {
                const dx = moveEvent.clientX - startX;
                const newW = Math.max(260, Math.min(800, startWidth + dx));
                leftPanel.style.width = `${newW}px`;
            };

            const onMouseUp = () => {
                splitterLeft.classList.remove('dragging');
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
                if (currentParsedData && currentEngine === 'svg') {
                    renderNativeSVGCanvas(currentParsedData, true);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });
    }

    const splitterRight = document.getElementById('splitter-right');
    const rightPanel = document.querySelector('.bom-right-panel');
    if (splitterRight && rightPanel) {
        splitterRight.addEventListener('mousedown', (e) => {
            e.preventDefault();
            splitterRight.classList.add('dragging');
            const startX = e.clientX;
            const startWidth = rightPanel.getBoundingClientRect().width;

            const onMouseMove = (moveEvent) => {
                const dx = startX - moveEvent.clientX;
                const newW = Math.max(260, Math.min(800, startWidth + dx));
                rightPanel.style.width = `${newW}px`;
            };

            const onMouseUp = () => {
                splitterRight.classList.remove('dragging');
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
                if (currentParsedData && currentEngine === 'svg') {
                    renderNativeSVGCanvas(currentParsedData, true);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });
    }

    // Bulk Script Processing Hooks
    
    function showModalReport(title, htmlContent) {
        const modal = document.getElementById('table-sources-modal');
        const header = document.getElementById('table-sources-header-text');
        const content = document.getElementById('table-sources-report-content');
        if (modal && header && content) {
            header.innerHTML = title;
            content.innerHTML = htmlContent;
            modal.style.display = 'flex';
        }
    }

    function renderDataDictionary(registry) {
        addDiagnosticLog('info', 'Generating Data Dictionary...');
        let html = '<div style="font-family: Arial, sans-serif; padding: 10px;">';
        html += '<p>Generated from SQL comments in the uploaded bulk script.</p>';
        
        Object.keys(registry.tables).sort().forEach(t => {
            const table = registry.tables[t];
            html += `<div style="margin-bottom: 24px; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden;">`;
            html += `<div style="background: #F8FAFC; padding: 12px 16px; border-bottom: 1px solid #E2E8F0;">`;
            html += `<h4 style="margin: 0; color: #0F172A; font-size: 16px;">🗄️ ${escapeHTML(table.name)}</h4>`;
            if (table.description) {
                html += `<p style="margin: 4px 0 0 0; font-size: 13px; color: #475569;"><em>${escapeHTML(table.description)}</em></p>`;
            }
            html += `</div>`;
            
            html += `<table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 13px;">`;
            html += `<tr style="background: #F1F5F9; color: #334155;"><th style="padding: 8px 16px; border-bottom: 1px solid #E2E8F0;">Column</th><th style="padding: 8px 16px; border-bottom: 1px solid #E2E8F0;">Data Type</th><th style="padding: 8px 16px; border-bottom: 1px solid #E2E8F0;">Constraints</th></tr>`;
            
            table.columns.forEach(col => {
                const constraints = [];
                if (col.isPK) constraints.push('<span style="color: #D97706; font-weight: bold;">PK</span>');
                if (col.isFK) constraints.push(`<span style="color: #2563EB; font-weight: bold;">FK -> ${escapeHTML(col.references)}</span>`);
                
                html += `<tr>`;
                html += `<td style="padding: 8px 16px; border-bottom: 1px solid #F1F5F9; font-weight: bold; color: #0F172A;">${escapeHTML(col.name)}</td>`;
                html += `<td style="padding: 8px 16px; border-bottom: 1px solid #F1F5F9; color: #475569; font-family: monospace;">${escapeHTML(col.type)}</td>`;
                html += `<td style="padding: 8px 16px; border-bottom: 1px solid #F1F5F9;">${constraints.join(', ') || '-'}</td>`;
                html += `</tr>`;
            });
            html += `</table></div>`;
        });
        
        html += '</div>';
        showModalReport('📖 Data Dictionary', html);
    }

    function renderImpactAnalysis(registry) {
        addDiagnosticLog('info', 'Generating Impact Analysis...');
        
        // Invert flows: Map Source Table -> Array of Downstream Views/Procs
        const impactMap = {};
        registry.flows.forEach(f => {
            if (!impactMap[f.source]) impactMap[f.source] = [];
            impactMap[f.source].push({ target: f.target, type: f.flowType });
        });
        
        let html = '<div style="font-family: Arial, sans-serif; padding: 10px;">';
        html += '<p>Identifies downstream views and procedures that will be affected if a source table schema is altered.</p>';
        
        const sortedSources = Object.keys(impactMap).sort((a, b) => impactMap[b].length - impactMap[a].length);
        
        if (sortedSources.length === 0) {
            html += '<p>No data flows detected.</p>';
        } else {
            html += `<table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">`;
            html += `<tr style="background: #F1F5F9; color: #334155;"><th style="padding: 10px; border-bottom: 2px solid #E2E8F0;">Source Table</th><th style="padding: 10px; border-bottom: 2px solid #E2E8F0;">Impact Score</th><th style="padding: 10px; border-bottom: 2px solid #E2E8F0;">Downstream Dependencies</th></tr>`;
            
            sortedSources.forEach(src => {
                const targets = impactMap[src];
                const score = targets.length;
                let severityColor = '#22C55E';
                if (score > 5) severityColor = '#EAB308';
                if (score > 10) severityColor = '#EF4444';
                
                html += `<tr>`;
                html += `<td style="padding: 10px; border-bottom: 1px solid #E2E8F0; font-weight: bold; color: #0F172A;">🗄️ ${escapeHTML(src)}</td>`;
                html += `<td style="padding: 10px; border-bottom: 1px solid #E2E8F0;"><span style="background: ${severityColor}; color: white; padding: 2px 8px; border-radius: 12px; font-weight: bold;">${score}</span></td>`;
                html += `<td style="padding: 10px; border-bottom: 1px solid #E2E8F0; color: #475569;">`;
                targets.forEach(t => {
                    html += `<div style="margin-bottom: 4px;">• ${escapeHTML(t.target)} <span style="font-size: 11px; color: #94A3B8;">(${escapeHTML(t.type)})</span></div>`;
                });
                html += `</td>`;
                html += `</tr>`;
            });
            html += `</table>`;
        }
        
        html += '</div>';
        showModalReport('💥 Dependency Impact Analysis', html);
    }

    function renderExplorerTree(registry, filterText = '') {
        const tree = document.getElementById('explorer-tree');
        if (!tree) return;
        
        let html = '';
        const filter = filterText.toLowerCase();

        const renderSection = (title, items, icon) => {
            const filtered = Object.values(items).filter(item => item.name.toLowerCase().includes(filter));
            if (filtered.length === 0) return '';
            
            let secHTML = `<div style="font-weight: bold; margin-top: 10px; color: #475569;">${title} (${filtered.length})</div>`;
            filtered.forEach(item => {
                secHTML += `
                    <div class="explorer-item" data-type="${item.type}" data-name="${escapeHTML(item.name)}" style="padding: 6px; cursor: pointer; border-bottom: 1px solid #F1F5F9; display: flex; align-items: center; gap: 8px;">
                        <span>${icon}</span>
                        <span style="font-family: monospace; font-size: 13px; color: #0F172A;">${escapeHTML(item.name)}</span>
                    </div>
                `;
            });
            return secHTML;
        };

        html += renderSection('Tables', registry.tables, '🗄️');
        html += renderSection('Views', registry.views, '👁️');
        html += renderSection('Stored Procedures', registry.procedures, '⚙️');

        if (!html) html = '<div style="color: #94A3B8; font-style: italic;">No objects found.</div>';
        tree.innerHTML = html;

        // Add click events
        tree.querySelectorAll('.explorer-item').forEach(el => {
            el.addEventListener('click', () => {
                // Remove active class from all
                tree.querySelectorAll('.explorer-item').forEach(e => e.style.background = 'transparent');
                el.style.background = '#E0F2FE';
                
                const type = el.getAttribute('data-type');
                const name = el.getAttribute('data-name');
                addDiagnosticLog('info', `Selected ${type}: ${name}. Rendering diagram...`);
                
                let dataToRender = null;
                if (type === 'view' && registry.views[name]) {
                    dataToRender = registry.views[name].parsedData;
                } else if (type === 'procedure' && registry.procedures[name]) {
                    dataToRender = registry.procedures[name].parsedData;
                }

                if (dataToRender) {
                    currentParsedData = dataToRender;
                    // Ensure the empty state is hidden
                    const emptyState = document.getElementById('canvas-empty-state');
                    if (emptyState) emptyState.style.display = 'none';
                    
                    renderNativeSVGCanvas(currentParsedData, true);
                } else {
                    addDiagnosticLog('info', `No detailed diagram available for ${type} ${name} yet (Base table).`);
                }
            });
        });
    }

    function handleBulkFileUpload(file) {
        if (!file || !file.name.endsWith('.sql')) {
            alert('Please select a valid .sql file.');
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const fileContent = e.target.result;
            addDiagnosticLog('info', `Loaded bulk script file: ${file.name} (${Math.round(file.size / 1024)} KB). Processing...`);
            
            try {
                const statements = SQLMindMapParser.splitBulkScript ? SQLMindMapParser.splitBulkScript(fileContent) : [];
                addDiagnosticLog('success', `Found ${statements.length} SQL statements. Parsing objects...`);
                
                const registry = SQLMindMapParser.processBulkScript(statements);
                addDiagnosticLog('success', `Bulk Parse Complete: ${Object.keys(registry.tables).length} Tables, ${Object.keys(registry.views).length} Views, ${Object.keys(registry.procedures).length} Procedures.`);
                
                const explorerSidebar = document.getElementById('bulk-explorer-sidebar');
                if (explorerSidebar) {
                    explorerSidebar.style.display = 'flex';
                    
                    // Inject action buttons at the top if they don't exist
                    let actionArea = document.getElementById('bulk-action-area');
                    if (!actionArea) {
                        actionArea = document.createElement('div');
                        actionArea.id = 'bulk-action-area';
                        actionArea.style.cssText = 'display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap;';
                        
                        const btnDict = document.createElement('button');
                        btnDict.type = 'button';
                        btnDict.className = 'bom-btn bom-btn-sm';
                        btnDict.style.cssText = 'flex: 1; background: #FFFBEB; color: #B45309; border: 1px solid #FDE68A;';
                        btnDict.innerHTML = '📖 Data Dictionary';
                        btnDict.onclick = () => renderDataDictionary(registry);
                        
                        const btnImpact = document.createElement('button');
                        btnImpact.type = 'button';
                        btnImpact.className = 'bom-btn bom-btn-sm';
                        btnImpact.style.cssText = 'flex: 1; background: #FEE2E2; color: #B91C1C; border: 1px solid #FECACA;';
                        btnImpact.innerHTML = '💥 Impact Analysis';
                        btnImpact.onclick = () => renderImpactAnalysis(registry);
                        
                        actionArea.appendChild(btnDict);
                        actionArea.appendChild(btnImpact);
                        
                        // insert after the search input
                        const searchInput = document.getElementById('bulk-search');
                        searchInput.parentNode.insertBefore(actionArea, searchInput.nextSibling);
                    }
                }
                
                renderExplorerTree(registry);

                const searchInput = document.getElementById('bulk-search');
                if (searchInput) {
                    searchInput.addEventListener('input', (ev) => {
                        renderExplorerTree(registry, ev.target.value);
                    });
                }
                
            } catch (err) {
                addDiagnosticLog('error', `Bulk Processing Error: ${err.message}`, err);
                alert(`Error processing file: ${err.message}`);
            }
        };
        reader.onerror = () => {
            alert('Failed to read file.');
        };
        reader.readAsText(file);
    }

    // Mode Toggle Logic
    const btnModeSingle = document.getElementById('btn-mode-single');
    const btnModeBulk = document.getElementById('btn-mode-bulk');
    const singleQueryContainer = document.getElementById('single-query-container');
    const bulkDatabaseContainer = document.getElementById('bulk-database-container');

    if (btnModeSingle && btnModeBulk) {
        btnModeSingle.addEventListener('click', () => {
            btnModeSingle.classList.add('active');
            btnModeSingle.style.background = '#FFF';
            btnModeSingle.style.color = '#0F172A';
            btnModeSingle.style.boxShadow = '0 1px 3px rgba(0,0,0,0.1)';
            
            btnModeBulk.classList.remove('active');
            btnModeBulk.style.background = 'transparent';
            btnModeBulk.style.color = '#64748B';
            btnModeBulk.style.boxShadow = 'none';

            singleQueryContainer.style.display = 'block';
            bulkDatabaseContainer.style.display = 'none';
        });

        btnModeBulk.addEventListener('click', () => {
            btnModeBulk.classList.add('active');
            btnModeBulk.style.background = '#FFF';
            btnModeBulk.style.color = '#0F172A';
            btnModeBulk.style.boxShadow = '0 1px 3px rgba(0,0,0,0.1)';
            
            btnModeSingle.classList.remove('active');
            btnModeSingle.style.background = 'transparent';
            btnModeSingle.style.color = '#64748B';
            btnModeSingle.style.boxShadow = 'none';

            singleQueryContainer.style.display = 'none';
            bulkDatabaseContainer.style.display = 'flex';
        });
    }

    // Bulk File Upload Zone Logic
    const bulkUploadZone = document.getElementById('bulk-upload-zone');
    const bulkFileInput = document.getElementById('bulk-file-input');
    
    if (bulkUploadZone && bulkFileInput) {
        bulkUploadZone.addEventListener('click', () => bulkFileInput.click());
        
        bulkUploadZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            bulkUploadZone.style.background = '#F1F5F9';
            bulkUploadZone.style.borderColor = '#3B82F6';
        });
        
        bulkUploadZone.addEventListener('dragleave', () => {
            bulkUploadZone.style.background = '#F8FAFC';
            bulkUploadZone.style.borderColor = '#94A3B8';
        });
        
        bulkUploadZone.addEventListener('drop', (e) => {
            e.preventDefault();
            bulkUploadZone.style.background = '#F8FAFC';
            bulkUploadZone.style.borderColor = '#94A3B8';
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                handleBulkFileUpload(e.dataTransfer.files[0]);
            }
        });

        bulkFileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length > 0) {
                handleBulkFileUpload(e.target.files[0]);
            }
        });
    }

    // Auto-load initial example cleanly using Native SVG Engine by default
    const ddlInput = document.getElementById('ddl-input');
    const sqlInput = document.getElementById('sql-input');
    if (ddlInput) ddlInput.value = BOM_EXAMPLE_DDL.trim();
    if (sqlInput) sqlInput.value = BOM_EXAMPLE_SQL.trim();
    persistentNodePositions = {};
    runEngineSafe('svg');
});
