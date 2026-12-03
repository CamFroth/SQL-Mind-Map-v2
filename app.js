let currentBulkRegistry = null;
let currentParsedData = null;
let currentAuditResult = null;
let currentDDLSchemas = {};
let currentWorkspaceResult = null;
let savedQueries = [];
let nextQuerySeq = 1;
let editingQueryId = null;
let isQueryEditorOpen = true;
let ddlViewsExpanded = false;
let ddlProcsExpanded = false;
let showUnreferencedDeps = true;
let currentEngine = 'svg';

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

function setStatus(msg, level = 'info') {
    const bar = document.getElementById('status-bar');
    if (!bar) return;
    bar.textContent = msg || '';
    bar.className = level === 'error' ? 'status-message error' : 'status-message';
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

// SQLMindMapParser is now in parser.js
// ============================================================================
// 2B. TABLE SOURCES REPORT GENERATOR
// ============================================================================

function generateTableSourcesReport(parsedData, sqlText) {
    if (!parsedData || !parsedData.tables) return { tables: [], summary: {} };

    const baseTables = [];

    Object.entries(parsedData.tables).forEach(([key, entity]) => {
        if (entity.type !== 'table' && entity.type !== 'view') return;

        // Columns used from this table/view across the query
        const usedColumns = SQLMindMapParser.extractQueryColumnsForTable(sqlText, key, parsedData);

        // DDL-defined columns (if CREATE TABLE was provided)
        const ddlColumns = (entity.columns || []).map(c => ({
            name: c.name,
            type: c.type,
            isPK: c.isPK || false,
            isCompositePK: c.isCompositePK || false,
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

        // Downstream consumers — which CTEs, views, tables, or output reference this table
        const consumers = parsedData.flows
            .filter(f => f.source === key)
            .map(f => ({
                name: parsedData.tables[f.target] ? parsedData.tables[f.target].name : f.target,
                key: f.target,
                type: parsedData.tables[f.target] ? parsedData.tables[f.target].type : 'unknown',
                flowType: f.flowType
            }));

        // Aliases used for this table across all blocks
        const aliasSet = new Set();
        Object.entries(parsedData.aliasMap || {}).forEach(([alias, tbl]) => {
            if (tbl === key && alias !== key) aliasSet.add(alias);
        });
        Object.values(parsedData.tables || {}).forEach(ent => {
            if (ent.aliasMap) {
                Object.entries(ent.aliasMap).forEach(([alias, tbl]) => {
                    if (tbl === key && alias !== key) aliasSet.add(alias);
                });
            }
        });
        const aliases = Array.from(aliasSet);

        baseTables.push({
            name: key,
            entityType: entity.type,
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
        const ddlBadge = tbl.hasDDL ?
            '<span class="tsr-badge tsr-badge-ddl-yes">DDL</span>' :
            '<span class="tsr-badge tsr-badge-ddl-no">No DDL</span>';

        const aliasText = tbl.aliases.length > 0 ?
            ` <span style="font-size: 11px; color: #64748B; font-weight: normal;">(aliases: ${escapeHTML(tbl.aliases.join(', '))})</span>` :
            '';

        const typeTag = tbl.entityType === 'view' ? 'VIEW' : 'BASE TABLE';
        html += `<div class="tsr-table-section">`;
        html += `<div class="tsr-table-header">
            <span class="tsr-table-name">${escapeHTML(tbl.name.toUpperCase())}</span>
            <span class="tsr-badge tsr-badge-table">${typeTag}</span>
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
                const pkLabel = (ddlCol && ddlCol.isCompositePK) ? 'PK (Comp)' : 'PK';
                const keyStr = ddlCol && ddlCol.isPK ? ` <span style="color: #DC2626; font-weight: bold;">${pkLabel}</span>` : (ddlCol && ddlCol.isFK ? ' <span style="color: #2563EB; font-weight: bold;">FK</span>' : '');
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
            html += `<span class="tsr-no-data">All DDL columns referenced</span>`;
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
                const typeLabel = c.type === 'cte' ? 'CTE' : (c.type === 'output' ? 'OUTPUT' : (c.type === 'view' ? 'VIEW' : 'TABLE'));
                const displayName = (c.key === 'main_query_output' || c.name === 'main_query_output') ? 'Final Query Output' : c.name;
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
        text += `TABLE: ${tbl.name.toUpperCase()}${tbl.hasDDL ? ' [DDL]' : ' [No DDL]'}`;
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

    const cyContainer = document.getElementById('cy-canvas');
    const emptyState = document.getElementById('canvas-empty-state');

    const totalTables = Object.values(parsedData.tables).filter(t => t.type === 'table' || t.type === 'view').length;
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

    renderNativeSVGCanvas(parsedData, keepExistingPositions === true);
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
        if (!entity) {
            depthCache[key] = 0;
            return 0;
        }
        const upstreamKeys = parsedData.flows
            .filter(f => f.target === key && f.source !== key && parsedData.tables[f.source])
            .map(f => f.source);

        if (entity.type === 'table' && upstreamKeys.length === 0) {
            depthCache[key] = 0;
            return 0;
        }
        if (visited.has(key)) return 0; // avoid dependency cycles
        visited.add(key);

        let maxUpstreamDepth = -1;
        upstreamKeys.forEach(upKey => {
            const d = getDepth(upKey, new Set(visited));
            if (d > maxUpstreamDepth) maxUpstreamDepth = d;
        });

        let calculated = maxUpstreamDepth + 1;
        if (entity.type === 'cte' && calculated < 1) calculated = 1;
        if (entity.type === 'view' && calculated < 1) calculated = 1;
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
        const showAllCols = document.getElementById('chk-show-all-cols') && document.getElementById('chk-show-all-cols').checked;

        nodes.forEach(key => {
            const entity = parsedData.tables[key];
            const colList = entity.columns || [];
            const displayLimit = showAllCols ? colList.length : Math.min(colList.length, 12);
            const boxHeight = Math.max(140, displayLimit * 20 + 56);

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
        const showAllCols = document.getElementById('chk-show-all-cols') && document.getElementById('chk-show-all-cols').checked;
        const colLimit = showAllCols ? colList.length : 12;
        const displayedCols = colList.slice(0, colLimit);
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

        const condPairs = SQLMindMapParser.parseJoinConditionPairs ? SQLMindMapParser.parseJoinConditionPairs(j.condition) : [];
        const localJoinAliasMap = (j.blockOwner && parsedData.tables[j.blockOwner] && parsedData.tables[j.blockOwner].aliasMap) || parsedData.aliasMap;
        for (const cp of condPairs) {
            const a1 = cp.leftAlias, c1 = cp.leftCol;
            const a2 = cp.rightAlias, c2 = cp.rightCol;
            const t1 = localJoinAliasMap[a1] || a1;
            const t2 = localJoinAliasMap[a2] || a2;

            if (t1 === j.source && t2 === j.target && colAnchorMap[`${j.source}.${c1}`] && colAnchorMap[`${j.target}.${c2}`]) {
                const anc1 = colAnchorMap[`${j.source}.${c1}`];
                const anc2 = colAnchorMap[`${j.target}.${c2}`];
                startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                startY = anc1.y;
                endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                endY = anc2.y;
                break;
            } else if (t2 === j.source && t1 === j.target && colAnchorMap[`${j.source}.${c2}`] && colAnchorMap[`${j.target}.${c1}`]) {
                const anc1 = colAnchorMap[`${j.source}.${c2}`];
                const anc2 = colAnchorMap[`${j.target}.${c1}`];
                startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                startY = anc1.y;
                endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                endY = anc2.y;
                break;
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
            joinColor = '#EA580C';
            strokeW = '3';
            markerId = 'arrow-join-final';
            badgeLabel = `FINAL: ${j.joinType}`;
            badgeBg = '#FFF7ED';
            badgeBorder = '#F97316';
            badgeTextColor = '#C2410C';
        } else if (j.blockOwner) {
            const ownerIdx = Object.keys(parsedData.tables).indexOf(j.blockOwner);
            joinColor = getEntityColor(j.blockOwner, parsedData, ownerIdx !== -1 ? ownerIdx : 0);
            const safeOwnerId = j.blockOwner.replace(/[^a-zA-Z0-9_-]/g, '_');
            markerId = `arrow-join-${safeOwnerId}`;
            strokeW = '2.5';
            badgeLabel = `${j.blockOwner}: ${j.joinType}`;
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
        const tgtAliasMap = (tgtEntity && tgtEntity.aliasMap) || parsedData.aliasMap;
        if (tgtEntity && tgtEntity.columns) {
            tgtEntity.columns.forEach(tgtCol => {
                const matchesSource = (tgtCol.srcTables && tgtCol.srcTables.includes(f.source)) || (tgtCol.srcTable === f.source);

                if (tgtCol.sourceCols && tgtCol.sourceCols.length > 0) {
                    tgtCol.sourceCols.forEach(sc => {
                        let scTbl = sc.srcTable || (sc.tblPrefix ? (tgtAliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase()) : null);
                        if (!scTbl && parsedData.tables[f.source] && parsedData.tables[f.source].columns.some(c => c.name.toLowerCase() === sc.srcCol.toLowerCase())) {
                            scTbl = f.source;
                        }
                        if (scTbl === f.source || (!scTbl && matchesSource)) {
                            colPairs.push({ srcCol: sc.srcCol, tgtCol: tgtCol.name, isMissing: !!tgtCol.isMissing });
                        }
                    });
                } else if (matchesSource && tgtCol.srcCol) {
                    colPairs.push({ srcCol: tgtCol.srcCol, tgtCol: tgtCol.name, isMissing: !!tgtCol.isMissing });
                } else if (!tgtCol.srcTable && (!tgtCol.srcTables || tgtCol.srcTables.length === 0) && parsedData.tables[f.source] && parsedData.tables[f.source].columns) {
                    const hasCol = parsedData.tables[f.source].columns.some(c => c.name.toLowerCase() === (tgtCol.srcCol || tgtCol.name).toLowerCase());
                    if (hasCol) {
                        colPairs.push({ srcCol: tgtCol.srcCol || tgtCol.name, tgtCol: tgtCol.name, isMissing: !!tgtCol.isMissing });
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
                let startY = pos1.y + pos1.height - 14;
                let endX = pos2.x;
                let endY = pos2.y + pos2.height - 14;

                if (anc1 && anc2) {
                    startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                    startY = anc1.y;
                    endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                    endY = anc2.y;
                } else if (anc2) {
                    startX = pos1.x < pos2.x ? pos1.x + pos1.width : pos1.x;
                    startY = pos1.y + pos1.height - 14;
                    endX = pos1.x < pos2.x ? anc2.leftX : anc2.rightX;
                    endY = anc2.y;
                } else if (anc1) {
                    startX = pos1.x < pos2.x ? anc1.rightX : anc1.leftX;
                    startY = anc1.y;
                    endX = pos1.x < pos2.x ? pos2.x : pos2.x + pos2.width;
                    endY = pos2.y + pos2.height - 14;
                }

                const offset = Math.abs(endX - startX) * 0.4;
                const c1X = startX + (startX < endX ? offset : -offset);
                const c2X = endX + (startX < endX ? -offset : offset);
                const pathD = `M ${startX} ${startY} C ${c1X} ${startY}, ${c2X} ${endY}, ${endX} ${endY}`;

                const path = document.createElementNS(svgNS, 'path');
                path.setAttribute('d', pathD);
                path.setAttribute('stroke', pair.isMissing ? '#B42318' : flowColor);
                path.setAttribute('stroke-width', '2');
                path.setAttribute('stroke-dasharray', pair.isMissing ? '3,3' : '5,5');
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

        // If this source table provides no columns but IS involved in a join within this query block, 
        // suppress the fallback generic data arrow because the Join arrow already represents its relationship (e.g. as a filter)
        const hasJoin = parsedData.joins && parsedData.joins.some(j =>
            (j.source === f.source || j.target === f.source) && j.blockOwner === f.target
        );

        if (addedEdges.has(flowKey) || f.flowType === 'Join Flow' || hasJoin) return;
        let startX = pos1.x + pos1.width;
        let startY = pos1.y + 20; // Top-right of parent
        let endX = pos2.x;
        let endY = pos2.y + 20; // Top-left of child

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
        let borderColor = entity.type === 'output' ? '#CC4400' : (entity.type === 'view' ? '#0F766E' : nodeColor);
        let badge = entity.type === 'table' ? '[TABLE]' : (entity.type === 'cte' ? '[CTE]' : (entity.type === 'view' ? '[VIEW]' : (entity.type === 'temp_table' ? '[TEMP]' : '[OUTPUT]')));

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
            warnIcon.setAttribute('x', pos.x + pos.width - 8);
            warnIcon.setAttribute('y', pos.y + 18);
            warnIcon.setAttribute('text-anchor', 'end');
            warnIcon.setAttribute('font-family', 'Consolas, monospace');
            warnIcon.setAttribute('font-size', '10');
            warnIcon.setAttribute('fill', '#FDE68A');
            warnIcon.setAttribute('title', 'No CREATE TABLE script attached. Double-click to add.');
            warnIcon.style.cursor = 'pointer';
            warnIcon.textContent = 'NO DDL';
            g.appendChild(warnIcon);
        }

        const showAllCols = document.getElementById('chk-show-all-cols') && document.getElementById('chk-show-all-cols').checked;
        const colLimit = showAllCols ? (entity.columns ? entity.columns.length : 0) : 12;
        const cols = entity.columns ? entity.columns.slice(0, colLimit) : [];

        cols.forEach((col, i) => {
            const rowY = pos.y + 48 + i * 20;
            const colText = document.createElementNS(svgNS, 'text');
            colText.setAttribute('x', pos.x + 10);
            colText.setAttribute('y', rowY);
            colText.setAttribute('font-family', 'Consolas, monospace');
            colText.setAttribute('font-size', '11');
            colText.setAttribute('fill', col.isMissing ? '#B42318' : '#222222');
            if (col.isMissing) {
                colText.setAttribute('font-weight', 'bold');
            }
            let prefix = col.isMissing ? '!  ' : (col.isPK ? (col.isCompositePK ? 'CPK ' : 'PK ') : (col.isFK ? 'FK ' : '   '));
            let renameSuffix = '';
            if (col.srcCol && col.srcCol.toLowerCase() !== col.name.toLowerCase()) {
                renameSuffix = ` (← ${col.tblPrefix ? col.tblPrefix + '.' : ''}${col.srcCol})`;
            }
            const typeBadgeText = col.isMissing ? 'MISSING' : col.type;
            colText.textContent = `${prefix}${col.name}${renameSuffix} [${typeBadgeText}]`;
            g.appendChild(colText);
        });

        if (cols.length === 0 && entity.type === 'table' && !entity.hasDDL) {
            const noColText = document.createElementNS(svgNS, 'text');
            noColText.setAttribute('x', pos.x + 12);
            noColText.setAttribute('y', pos.y + 54);
            noColText.setAttribute('font-family', 'Consolas, monospace');
            noColText.setAttribute('font-size', '11');
            noColText.setAttribute('fill', '#64748B');
            noColText.textContent = 'No DDL (double-click to add)';
            g.appendChild(noColText);
        }

        if (entity.columns && entity.columns.length > colLimit) {
            const moreText = document.createElementNS(svgNS, 'text');
            moreText.setAttribute('x', pos.x + 10);
            moreText.setAttribute('y', pos.y + 48 + colLimit * 20);
            moreText.setAttribute('font-family', 'Consolas, monospace');
            moreText.setAttribute('font-size', '10');
            moreText.setAttribute('font-style', 'italic');
            moreText.setAttribute('fill', '#666666');
            moreText.textContent = `... (+${entity.columns.length - colLimit} more columns)`;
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
        if (newZoom < 0.03) newZoom = 0.03;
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

function fitCanvasToContent() {
    const cyContainer = document.getElementById('cy-canvas');
    if (!cyContainer || !currentParsedData || !currentParsedData.tables) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    Object.keys(currentParsedData.tables).forEach(key => {
        if (hiddenNodeKeys.has(key)) return;
        const pos = persistentNodePositions[key];
        if (!pos) return;
        if (pos.x < minX) minX = pos.x;
        if (pos.y < minY) minY = pos.y;
        if (pos.x + pos.width > maxX) maxX = pos.x + pos.width;
        if (pos.y + pos.height > maxY) maxY = pos.y + pos.height;
    });

    if (!isFinite(minX) || !isFinite(minY)) return;

    const rect = cyContainer.getBoundingClientRect();
    const vw = rect.width || 800;
    const vh = rect.height || 600;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const pad = 48;

    const fitZoom = Math.max(0.03, Math.min(1.0, Math.min((vw - pad * 2) / bw, (vh - pad * 2) / bh)));
    currentCanvasZoom = fitZoom;
    currentCanvasPanX = (vw - bw * fitZoom) / 2 - minX * fitZoom;
    currentCanvasPanY = (vh - bh * fitZoom) / 2 - minY * fitZoom;
    updateViewportTransform();
}

function applySpaciousAutoLayout(parsedData) {
    if (!parsedData || !parsedData.tables) return;
    const visibleKeys = Object.keys(parsedData.tables).filter(k => !hiddenNodeKeys.has(k));
    if (visibleKeys.length === 0) return;

    const depthCache = {};
    const computeDepth = (key, visited = new Set()) => {
        if (depthCache[key] !== undefined) return depthCache[key];
        const ent = parsedData.tables[key];
        if (!ent) {
            depthCache[key] = 0;
            return 0;
        }
        const ups = parsedData.flows
            .filter(f => f.target === key && f.source !== key && parsedData.tables[f.source] && !hiddenNodeKeys.has(f.source))
            .map(f => f.source);
        if (ent.type === 'table' && ups.length === 0) {
            depthCache[key] = 0;
            return 0;
        }
        if (visited.has(key)) return 0;
        visited.add(key);

        let maxUp = -1;
        ups.forEach(upKey => {
            const d = computeDepth(upKey, new Set(visited));
            if (d > maxUp) maxUp = d;
        });
        let calc = maxUp + 1;
        if ((ent.type === 'cte' || ent.type === 'view') && calc < 1) calc = 1;
        if (ent.type === 'output' && calc < 1) calc = 2;
        depthCache[key] = calc;
        return calc;
    };

    visibleKeys.forEach(k => computeDepth(k));

    let maxNonOutputDepth = 0;
    visibleKeys.forEach(k => {
        const ent = parsedData.tables[k];
        if (ent && ent.type !== 'output' && depthCache[k] > maxNonOutputDepth) {
            maxNonOutputDepth = depthCache[k];
        }
    });

    const columnsByDepth = {};
    visibleKeys.forEach(k => {
        const ent = parsedData.tables[k];
        const d = (ent && ent.type === 'output') ? Math.max(depthCache[k], maxNonOutputDepth + 1) : depthCache[k];
        depthCache[k] = d;
        if (!columnsByDepth[d]) columnsByDepth[d] = [];
        columnsByDepth[d].push(k);
    });

    // Build adjacency map for edge counts & barycenter ordering
    const neighbors = {};
    const degreeCount = {};
    visibleKeys.forEach(k => {
        neighbors[k] = new Set();
        degreeCount[k] = 0;
    });
    (parsedData.flows || []).forEach(f => {
        if (neighbors[f.source] && neighbors[f.target] && f.source !== f.target) {
            neighbors[f.source].add(f.target);
            neighbors[f.target].add(f.source);
            degreeCount[f.source]++;
            degreeCount[f.target]++;
        }
    });
    (parsedData.joins || []).forEach(j => {
        if (neighbors[j.source] && neighbors[j.target] && j.source !== j.target) {
            neighbors[j.source].add(j.target);
            neighbors[j.target].add(j.source);
            degreeCount[j.source]++;
            degreeCount[j.target]++;
        }
    });

    const sortedDepths = Object.keys(columnsByDepth).map(d => parseInt(d, 10)).sort((a, b) => a - b);
    sortedDepths.forEach(d => {
        columnsByDepth[d].sort((a, b) => {
            const diff = (degreeCount[b] || 0) - (degreeCount[a] || 0);
            return diff !== 0 ? diff : a.localeCompare(b);
        });
    });

    // Barycenter ordering pass helper (keeps functions out of loops)
    const orderLayerByNeighbors = (layerKeys, rankLookup, preferredDirDepth, targetDepth) => {
        const scored = layerKeys.map((k, origIdx) => {
            let sum = 0;
            let count = 0;
            neighbors[k].forEach(nb => {
                if (rankLookup[nb] !== undefined && (targetDepth === null || depthCache[nb] === targetDepth || (preferredDirDepth < 0 ? depthCache[nb] < targetDepth : depthCache[nb] > targetDepth))) {
                    sum += rankLookup[nb];
                    count++;
                }
            });
            return { key: k, score: count > 0 ? (sum / count) : (origIdx + 0.5) };
        });
        scored.sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
        return scored.map(item => item.key);
    };

    const buildRankLookup = () => {
        const map = {};
        sortedDepths.forEach(d => {
            columnsByDepth[d].forEach((k, idx) => { map[k] = idx; });
        });
        return map;
    };

    for (let sweep = 0; sweep < 2; sweep++) {
        let ranks = buildRankLookup();
        for (let i = 1; i < sortedDepths.length; i++) {
            const d = sortedDepths[i];
            columnsByDepth[d] = orderLayerByNeighbors(columnsByDepth[d], ranks, -1, d);
            ranks = buildRankLookup();
        }
        for (let i = sortedDepths.length - 2; i >= 0; i--) {
            const d = sortedDepths[i];
            columnsByDepth[d] = orderLayerByNeighbors(columnsByDepth[d], ranks, 1, d);
            ranks = buildRankLookup();
        }
    }

    const showAllCols = document.getElementById('chk-show-all-cols') && document.getElementById('chk-show-all-cols').checked;
    const nodeWidth = 330;
    const heights = {};
    visibleKeys.forEach(k => {
        const colList = (parsedData.tables[k] && parsedData.tables[k].columns) ? parsedData.tables[k].columns : [];
        const displayLimit = showAllCols ? colList.length : Math.min(colList.length, 12);
        heights[k] = Math.max(140, displayLimit * 20 + 56);
    });

    // Place each column with generous vertical gaps scaled by node connectivity & column heights
    const colHeights = {};
    let maxColHeight = 0;
    const colVerticalPositions = {};

    sortedDepths.forEach(d => {
        const colKeys = columnsByDepth[d];
        let yCursor = 0;
        const ys = [];
        colKeys.forEach((k, idx) => {
            ys.push(yCursor);
            const h = heights[k];
            const deg = degreeCount[k] || 0;
            const vGap = idx < colKeys.length - 1 ? Math.max(150, 120 + Math.min(180, deg * 22)) : 0;
            yCursor += h + vGap;
        });
        colVerticalPositions[d] = ys;
        colHeights[d] = yCursor;
        if (yCursor > maxColHeight) maxColHeight = yCursor;
    });

    // Compute horizontal X positions with generous gaps scaled by inter-column edge count
    let xCursor = 80;
    sortedDepths.forEach((d, colIdx) => {
        const colKeys = columnsByDepth[d];
        const yOffset = Math.max(60, 60 + (maxColHeight - colHeights[d]) / 2);

        colKeys.forEach((k, idx) => {
            persistentNodePositions[k] = {
                x: xCursor,
                y: yOffset + colVerticalPositions[d][idx],
                width: nodeWidth,
                height: heights[k]
            };
        });

        let crossEdges = 0;
        if (colIdx < sortedDepths.length - 1) {
            const nextDepth = sortedDepths[colIdx + 1];
            colKeys.forEach(k => {
                neighbors[k].forEach(nb => {
                    if (depthCache[nb] >= nextDepth) crossEdges++;
                });
            });
        }
        const hGap = Math.max(360, Math.min(760, 320 + crossEdges * 28));
        xCursor += nodeWidth + hGap;
    });

    renderNativeSVGCanvas(parsedData, true);
    fitCanvasToContent();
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
        const entityAliasMap = entity.aliasMap || parsedData.aliasMap;
        if (colDef) {
            // If the column has unionSources (from UNION arms), trace each arm separately
            if (colDef.sourceCols && colDef.sourceCols.length > 0) {
                colDef.sourceCols.forEach(sc => {
                    let upstreamTbl = sc.srcTable || (sc.tblPrefix ? (entityAliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase()) : null);
                    if (upstreamTbl && parsedData.tables[upstreamTbl]) {
                        results.push(...getUltimateColumnSources(upstreamTbl, sc.srcCol, parsedData, new Set(visited)));
                    } else if (entity.sources && entity.sources.length > 0) {
                        entity.sources.forEach(srcTbl => {
                            if (parsedData.tables[srcTbl]) {
                                const hasCol = (parsedData.tables[srcTbl].columns || []).some(c => c.name.toLowerCase() === sc.srcCol.toLowerCase());
                                if (hasCol || entity.sources.length === 1) {
                                    results.push(...getUltimateColumnSources(srcTbl, sc.srcCol, parsedData, new Set(visited)));
                                }
                            }
                        });
                    }
                });
            } else if (colDef.unionSources && colDef.unionSources.length > 0) {
                colDef.unionSources.forEach(us => {
                    const srcColName = us.srcCol || colDef.srcCol || colName;
                    let upTbl = us.srcTable || null;
                    if (!upTbl && us.tblPrefix) {
                        upTbl = entityAliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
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
                const tablesToTrace = (colDef.srcTables && colDef.srcTables.length > 0) ?
                    colDef.srcTables :
                    (colDef.srcTable ? [colDef.srcTable] : []);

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

    let typeBadge = entity.type === 'table' ? 'Table' : (entity.type === 'cte' ? 'CTE' : (entity.type === 'view' ? 'View' : (entity.type === 'temp_table' ? 'Temp Table' : 'Output')));
    const colCount = entity.columns ? entity.columns.length : 0;
    const definedInMeta = entity.definedIn ? ` &middot; Defined in: ${escapeHTML(entity.definedIn)}` : '';

    let html = `
        <div class="inspector-header-bar">
            <div>
                <div class="inspector-entity-name">${escapeHTML(entity.name)}</div>
                <div class="inspector-meta">${typeBadge} &middot; ${colCount} column${colCount === 1 ? '' : 's'}${definedInMeta}</div>
            </div>
            <div class="inspector-color-controls">
                <input type="color" id="inspector-color-picker" value="${getEntityColor(nodeId, currentParsedData)}" title="Node and lineage color" style="width: 32px; height: 32px; padding: 2px; border: 1.5px solid #001F43; border-radius: 4px; cursor: pointer; background: #FFFFFF;">
                <button type="button" id="btn-reset-entity-color" class="toolbar-btn toolbar-btn-compact" title="Reset color">Reset</button>
            </div>
        </div>
    `;

    const nodeAuditFindings = (currentAuditResult && currentAuditResult.byEntity && currentAuditResult.byEntity[nodeId]) ?
        currentAuditResult.byEntity[nodeId] :
        [];
    if (nodeAuditFindings.length > 0) {
        html += `<div class="inspector-section-title">Audit Findings (${nodeAuditFindings.length})</div>`;
        nodeAuditFindings.forEach(f => {
            html += `
                <div class="inspector-audit-item sev-${escapeHTML(f.severity)}">
                    <div class="inspector-audit-rule">
                        <span class="sev-pill sev-${escapeHTML(f.severity)}">${escapeHTML(f.severity)}</span>
                        <span>${escapeHTML(f.rule)}</span>
                        <span style="margin-left: auto; color: #546070; font-family: var(--font-mono); font-size: 11px;">L${f.line || 1}</span>
                    </div>
                    <div class="inspector-audit-msg">${escapeHTML(f.message)}</div>
                </div>
            `;
        });
    }

    html += `<div class="inspector-section-title">Columns</div>`;
    if (entity.columns && entity.columns.length > 0) {
        html += `
            <table class="bom-table">
                <thead>
                    <tr>
                        <th>Key</th>
                        <th>Column</th>
                        <th>Source</th>
                        <th>Type</th>
                        <th>Ref</th>
                    </tr>
                </thead>
                <tbody>
        `;
        entity.columns.forEach(col => {
            let pkLabel = col.isCompositePK ? 'CPK' : 'PK';
            let keyStr = col.isPK ? `<span class="badge-pk">${pkLabel}</span>` : '';
            if (col.isFK) keyStr += '<span class="badge-fk">FK</span>';
            if (!keyStr) keyStr = '-';

            let sourceInfo = '-';
            if (col.srcCol && col.srcCol.toLowerCase() !== col.name.toLowerCase()) {
                sourceInfo = `<span style="background: #FEF3C7; color: #92400E; padding: 1px 4px; border-radius: 2px; font-size: 11px;">&larr; ${escapeHTML(col.tblPrefix ? col.tblPrefix + '.' : '')}${escapeHTML(col.srcCol)}</span>`;
            } else if (col.srcCol) {
                sourceInfo = `<span style="color: #64748B; font-size: 11px;">${escapeHTML(col.tblPrefix ? col.tblPrefix + '.' : '')}${escapeHTML(col.srcCol)}</span>`;
            }

            html += `
                <tr${col.isMissing ? ' style="background: #FEF3F2;"' : ''}>
                    <td>${keyStr}</td>
                    <td><strong${col.isMissing ? ' style="color: #B42318;"' : ''}>${escapeHTML(col.name)}</strong></td>
                    <td>${sourceInfo}</td>
                    <td style="font-family: monospace; color: #1E40AF;">${col.isMissing ? '<span class="sev-pill sev-high">MISSING</span>' : escapeHTML(col.type)}</td>
                    <td style="font-size: 11px;">${escapeHTML(col.references || '-')}</td>
                </tr>
            `;
        });
        html += `</tbody></table>`;
    } else {
        html += `<p style="padding: 8px; color: #64748B; font-size: 11px;">No columns loaded. Add DDL in the DDL Schema tab or double-click the table node.</p>`;
    }

    if (entity.type === 'cte' || entity.type === 'output' || entity.type === 'view') {
        html += `<div class="inspector-section-title">Base Table Lineage</div>`;
        if (entity.columns && entity.columns.length > 0) {
            html += `
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>Column</th>
                            <th>Base Table</th>
                            <th>Source Column</th>
                            <th>Type</th>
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
                                <td><strong>${escapeHTML(col.name)}</strong></td>
                                <td>${escapeHTML(src.table)}</td>
                                <td style="font-family: monospace;">${escapeHTML(src.column)}</td>
                                <td style="font-family: monospace; color: #1E40AF;">${escapeHTML(src.type)}</td>
                            </tr>
                        `;
                    });
                } else {
                    html += `
                        <tr>
                            <td><strong>${escapeHTML(col.name)}</strong></td>
                            <td colspan="3" style="color: #64748B;">Computed / untraced</td>
                        </tr>
                    `;
                }
            });
            html += `</tbody></table>`;
        } else {
            html += `<p style="padding: 8px; color: #64748B; font-size: 11px;">No columns extracted.</p>`;
        }
    }

    if (currentParsedData && currentParsedData.joins) {
        const internalJoins = currentParsedData.joins.filter(j => j.blockOwner === nodeId);
        const downstreamJoins = currentParsedData.joins.filter(j => (j.source === nodeId || j.target === nodeId) && j.blockOwner !== nodeId);

        if (internalJoins.length > 0) {
            html += `
                <div class="inspector-section-title">Internal Joins</div>
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>Type</th>
                            <th>Tables</th>
                            <th>ON</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            internalJoins.forEach(j => {
                let partner = (j.source === nodeId || (j.blockOwner === nodeId && j.target !== nodeId)) ? j.target : j.source;
                if (j.source !== nodeId && j.target !== nodeId) partner = `${j.source} + ${j.target}`;
                html += `
                    <tr>
                        <td><strong>${escapeHTML(j.joinType)}</strong></td>
                        <td>${escapeHTML(partner)}</td>
                        <td style="font-family: monospace; font-size: 11px;">${escapeHTML(j.condition)}</td>
                    </tr>
                `;
            });
            html += `</tbody></table>`;
        }

        if (downstreamJoins.length > 0) {
            html += `
                <div class="inspector-section-title">Downstream Joins</div>
                <table class="bom-table">
                    <thead>
                        <tr>
                            <th>Type</th>
                            <th>Partner</th>
                            <th>In</th>
                            <th>ON</th>
                        </tr>
                    </thead>
                    <tbody>
            `;
            downstreamJoins.forEach(j => {
                let partner = j.source === nodeId ? j.target : j.source;
                html += `
                    <tr>
                        <td><strong>${escapeHTML(j.joinType)}</strong></td>
                        <td>${escapeHTML(partner)}</td>
                        <td style="font-size: 11px;">${escapeHTML(j.blockOwner || 'output')}</td>
                        <td style="font-family: monospace; font-size: 11px;">${escapeHTML(j.condition)}</td>
                    </tr>
                `;
            });
            html += `</tbody></table>`;
        }
    }

    if (entity.sql) {
        html += `
            <div class="inspector-section-title">SQL</div>
            <pre class="sql-snippet-box">${escapeHTML(entity.sql)}</pre>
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
            <div class="inspector-section-title">${escapeHTML(j.joinType)}</div>
            <table class="bom-table">
                <tbody>
                    <tr><th style="width: 32%;">Left</th><td><strong>${escapeHTML(j.source)}</strong></td></tr>
                    <tr><th>Right</th><td><strong>${escapeHTML(j.target)}</strong></td></tr>
                    <tr><th>Scope</th><td>${escapeHTML(j.blockOwner)}</td></tr>
                </tbody>
            </table>
            <div class="inspector-section-title">ON Condition</div>
            <pre class="sql-snippet-box">${escapeHTML(j.condition)}</pre>
        `;
    } else {
        inspector.innerHTML = `
            <div class="inspector-section-title">Data Flow</div>
            <table class="bom-table">
                <tbody>
                    <tr><th style="width: 32%;">Type</th><td>${escapeHTML(edgeData.flowType || edgeData.label || 'Data Flow')}</td></tr>
                    <tr><th>Source</th><td><strong>${escapeHTML(edgeData.source)}</strong></td></tr>
                    <tr><th>Target</th><td><strong>${escapeHTML(edgeData.target)}</strong></td></tr>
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

    const activeSqlText = document.getElementById('sql-input') ? document.getElementById('sql-input').value : '';
    const sqlParts = [activeSqlText];
    if (Array.isArray(savedQueries)) {
        savedQueries.forEach(q => {
            if (q && q.sql && q.id !== editingQueryId) sqlParts.push(q.sql);
        });
    }
    if (currentWorkspaceResult && Array.isArray(currentWorkspaceResult.units)) {
        currentWorkspaceResult.units.forEach(u => {
            if (u && u.kind === 'view' && u.sql) sqlParts.push(u.sql);
        });
    }
    const sqlText = sqlParts.filter(Boolean).join('\n;\n');
    const requiredCols = SQLMindMapParser.extractQueryColumnsForTable(sqlText, currentModalTableName, currentParsedData);
    const definedColNames = new Set(parsedSchema.columns.map(c => c.name.toLowerCase()));

    const missingCols = [];
    requiredCols.forEach(reqCol => {
        if (!definedColNames.has(reqCol)) {
            missingCols.push(reqCol);
        }
    });

    if (missingCols.length > 0) {
        errorBox.textContent = `Missing columns referenced by query for '${currentModalTableName}': ${missingCols.map(c => `'${c}'`).join(', ')}.`;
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

    setStatus(`Updated DDL for ${currentModalTableName}`);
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

            if (targetId === 'view-tab-svg' || targetId === 'sql-tab') {
                const ddlVal = document.getElementById('ddl-input') ? document.getElementById('ddl-input').value : '';
                renderDDLViewsSection(ddlVal);
                renderDDLProcsSection(ddlVal);
                const queriesForParse = getWorkspaceQueriesForParse();
                if (queriesForParse.length > 0 && currentParsedData && ddlVal !== lastParsedDDLText) {
                    lastParsedDDLText = ddlVal;
                    runEngineSafe('svg');
                }
            }
        });
    });

    const ddlBoxEl = document.getElementById('ddl-input');
    if (ddlBoxEl) {
        let ddlDebounceTimer = null;
        ddlBoxEl.addEventListener('input', () => {
            clearTimeout(ddlDebounceTimer);
            ddlDebounceTimer = setTimeout(() => {
                renderDDLViewsSection(ddlBoxEl.value);
                renderDDLProcsSection(ddlBoxEl.value);
            }, 220);
        });
        ddlBoxEl.addEventListener('change', () => {
            renderDDLViewsSection(ddlBoxEl.value);
            renderDDLProcsSection(ddlBoxEl.value);
            const queriesForParse = getWorkspaceQueriesForParse();
            if (queriesForParse.length > 0 || currentParsedData) {
                lastParsedDDLText = ddlBoxEl.value;
                runEngineSafe('svg');
            }
        });
    }

    function updateAuditToolbarBadge(auditRes) {
        const badgeEl = document.getElementById('audit-toolbar-badge');
        if (!badgeEl) return;
        const total = (auditRes && auditRes.findings) ? auditRes.findings.length : 0;
        badgeEl.textContent = String(total);
        if (total > 0) {
            badgeEl.classList.add('has-issues');
        } else {
            badgeEl.classList.remove('has-issues');
        }
    }

    function getWorkspaceQueriesForParse() {
        const sqlEl = document.getElementById('sql-input');
        const nameEl = document.getElementById('active-query-name');
        const draftSql = sqlEl ? sqlEl.value : '';
        const draftName = (nameEl && nameEl.value.trim()) ? nameEl.value.trim() : `Query ${nextQuerySeq}`;
        const list = [];

        savedQueries.forEach(q => {
            if (editingQueryId && q.id === editingQueryId && isQueryEditorOpen) {
                if (draftSql.trim()) {
                    list.push({ id: q.id, name: draftName, sql: draftSql, isDraft: false });
                }
            } else if (q.sql && q.sql.trim()) {
                list.push({ id: q.id, name: q.name, sql: q.sql, isDraft: false });
            }
        });

        if (!editingQueryId && draftSql.trim()) {
            list.push({ id: 'active_draft', name: draftName, sql: draftSql, isDraft: true });
        }

        return list;
    }

    function getCombinedWorkspaceSQL() {
        const parts = getWorkspaceQueriesForParse().map(q => q.sql);
        if (currentWorkspaceResult && Array.isArray(currentWorkspaceResult.units)) {
            currentWorkspaceResult.units.forEach(u => {
                if (u && u.kind === 'view' && u.sql) parts.push(u.sql);
            });
        }
        return parts.filter(Boolean).join('\n;\n');
    }

    function syncEditorVisibility() {
        const editorBox = document.getElementById('active-query-editor');
        const btnSave = document.getElementById('btn-save-query');
        const btnCancel = document.getElementById('btn-cancel-query-edit');
        if (savedQueries.length === 0) {
            isQueryEditorOpen = true;
        }
        if (editorBox) {
            editorBox.style.display = isQueryEditorOpen ? 'flex' : 'none';
        }
        if (btnSave) {
            btnSave.textContent = editingQueryId ? 'Update Query' : 'Save Query';
        }
        if (btnCancel) {
            btnCancel.style.display = (editingQueryId || savedQueries.length > 0) && isQueryEditorOpen ? 'inline-flex' : 'none';
        }
    }

    function startRenamingQueryCard(queryId, titleEl) {
        const targetQ = savedQueries.find(q => q.id === queryId);
        if (!targetQ || !titleEl || !titleEl.parentNode) return;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'query-card-rename-input';
        input.value = targetQ.name;
        input.setAttribute('aria-label', 'Rename query');

        const finishRename = (commit) => {
            if (!input.parentNode) return;
            if (commit) {
                const nextName = input.value.trim();
                if (nextName) {
                    targetQ.name = nextName;
                    if (editingQueryId === queryId) {
                        const activeNameEl = document.getElementById('active-query-name');
                        if (activeNameEl) activeNameEl.value = nextName;
                    }
                }
            }
            renderSavedQueriesList();
            if (commit) runEngineSafe();
        };

        input.addEventListener('keydown', (evt) => {
            if (evt.key === 'Enter') {
                evt.preventDefault();
                finishRename(true);
            } else if (evt.key === 'Escape') {
                evt.preventDefault();
                finishRename(false);
            }
        });
        input.addEventListener('blur', () => finishRename(true));

        titleEl.replaceWith(input);
        input.focus();
        input.select();
    }

    function renderSavedQueriesList() {
        const container = document.getElementById('saved-queries-list');
        const metaEl = document.getElementById('query-chain-meta');
        if (metaEl) {
            const qCount = savedQueries.length;
            const includedViews = (currentWorkspaceResult && currentWorkspaceResult.includedViewKeys) ?
                currentWorkspaceResult.includedViewKeys.length :
                0;
            const includedProcs = (currentWorkspaceResult && currentWorkspaceResult.includedProcKeys) ?
                currentWorkspaceResult.includedProcKeys.length :
                0;
            const hiddenProcs = (!showUnreferencedDeps && currentWorkspaceResult && currentWorkspaceResult.unreferencedProcKeys) ?
                currentWorkspaceResult.unreferencedProcKeys.length :
                0;
            const parts = [];
            if (qCount > 0) parts.push(`${qCount} saved quer${qCount === 1 ? 'y' : 'ies'}`);
            if (includedViews > 0) parts.push(`${includedViews} view${includedViews === 1 ? '' : 's'} linked`);
            if (includedProcs > 0) parts.push(`${includedProcs} proc${includedProcs === 1 ? '' : 's'} linked`);
            if (hiddenProcs > 0) parts.push(`${hiddenProcs} unref proc hidden`);
            metaEl.textContent = parts.join(' \u00b7 ');
        }

        syncEditorVisibility();
        if (!container) return;
        container.innerHTML = '';

        const summaryMap = {};
        if (currentWorkspaceResult && Array.isArray(currentWorkspaceResult.unitSummaries)) {
            currentWorkspaceResult.unitSummaries.forEach(s => { summaryMap[s.id] = s; });
        }

        savedQueries.forEach(q => {
            const card = document.createElement('div');
            card.className = 'query-card' + (editingQueryId === q.id ? ' editing' : '');
            card.setAttribute('data-query-id', q.id);

            const summary = summaryMap[q.id];
            const writesBadges = (summary && summary.writes && summary.writes.length > 0) ?
                summary.writes.map(w => `<span class="query-target-pill">Defines ${escapeHTML(w)}</span>`).join('') :
                '';
            const auditBadge = (summary && summary.findingCount > 0) ?
                `<span class="sev-pill sev-medium">${summary.findingCount} audit</span>` :
                '';

            const compactSql = q.sql.replace(/\s+/g, ' ').trim();
            const preview = compactSql.length > 120 ? compactSql.slice(0, 117) + '...' : compactSql;

            card.innerHTML = `
                <div class="query-card-header">
                    <div class="query-card-title-group">
                        <span class="query-card-title" title="${escapeHTML(q.name)}">${escapeHTML(q.name)}</span>
                        <div class="query-card-badges">${writesBadges}${auditBadge}</div>
                    </div>
                    <div class="query-card-actions">
                        <button type="button" class="toolbar-btn toolbar-btn-compact btn-edit-saved-query" title="Edit query SQL">${editingQueryId === q.id ? 'Editing' : 'Edit'}</button>
                        <button type="button" class="toolbar-btn toolbar-btn-compact btn-rename-saved-query" title="Rename query">Rename</button>
                        <button type="button" class="toolbar-btn toolbar-btn-compact btn-delete-saved-query" title="Delete query">Delete</button>
                    </div>
                </div>
                <div class="query-card-preview">${escapeHTML(preview)}</div>
            `;

            const titleEl = card.querySelector('.query-card-title');
            const btnEdit = card.querySelector('.btn-edit-saved-query');
            const btnRename = card.querySelector('.btn-rename-saved-query');
            const btnDelete = card.querySelector('.btn-delete-saved-query');

            if (btnEdit) {
                btnEdit.addEventListener('click', () => {
                    editingQueryId = q.id;
                    isQueryEditorOpen = true;
                    const sqlEl = document.getElementById('sql-input');
                    const nameEl = document.getElementById('active-query-name');
                    if (nameEl) nameEl.value = q.name;
                    if (sqlEl) {
                        sqlEl.value = q.sql;
                        sqlEl.focus();
                    }
                    renderSavedQueriesList();
                });
            }

            if (btnRename) {
                btnRename.addEventListener('click', () => {
                    startRenamingQueryCard(q.id, titleEl);
                });
            }

            if (btnDelete) {
                btnDelete.addEventListener('click', () => {
                    savedQueries = savedQueries.filter(item => item.id !== q.id);
                    if (editingQueryId === q.id) {
                        editingQueryId = null;
                        const sqlEl = document.getElementById('sql-input');
                        const nameEl = document.getElementById('active-query-name');
                        if (sqlEl) sqlEl.value = '';
                        if (nameEl) nameEl.value = `Query ${nextQuerySeq}`;
                    }
                    if (savedQueries.length === 0) isQueryEditorOpen = true;
                    persistentNodePositions = {};
                    renderSavedQueriesList();
                    runEngineSafe();
                });
            }

            container.appendChild(card);
        });
    }

    function renderDDLViewsSection(ddlText) {
        const section = document.getElementById('ddl-views-section');
        const listEl = document.getElementById('ddl-views-list');
        const countEl = document.getElementById('ddl-views-count');
        const btnToggle = document.getElementById('btn-toggle-ddl-views');
        const chevronEl = document.getElementById('ddl-views-chevron');
        if (!section || !listEl) return;

        const ddlObjs = window.SQLMindMapWorkspace ?
            window.SQLMindMapWorkspace.extractDDLObjects(ddlText || '') :
            { views: [], ignoredRoutines: [] };

        const views = ddlObjs.views || [];
        if (countEl) countEl.textContent = String(views.length);

        if (views.length === 0) {
            section.style.display = 'none';
            listEl.innerHTML = '';
            return;
        }

        section.style.display = 'block';
        listEl.style.display = ddlViewsExpanded ? 'flex' : 'none';
        if (btnToggle) btnToggle.setAttribute('aria-expanded', ddlViewsExpanded ? 'true' : 'false');
        if (chevronEl) chevronEl.textContent = ddlViewsExpanded ? '\u2212' : '+';

        const includedSet = new Set(
            (currentWorkspaceResult && currentWorkspaceResult.includedViewKeys) ?
                currentWorkspaceResult.includedViewKeys :
                []
        );

        listEl.innerHTML = '';
        views.forEach(v => {
            const isRef = includedSet.has(v.key);
            const card = document.createElement('div');
            card.className = 'ddl-view-card';
            card.innerHTML = `
                <div class="ddl-view-card-header">
                    <span class="ddl-view-name">${escapeHTML(v.name)}</span>
                    <span class="ddl-view-status ${isRef ? 'referenced' : 'available'}">${isRef ? 'Referenced' : 'Available'}</span>
                </div>
                <pre class="ddl-view-sql">${escapeHTML(v.sql)}</pre>
            `;
            listEl.appendChild(card);
        });
    }

    function renderDDLProcsSection(ddlText) {
        const section = document.getElementById('ddl-procs-section');
        const listEl = document.getElementById('ddl-procs-list');
        const countEl = document.getElementById('ddl-procs-count');
        const btnToggle = document.getElementById('btn-toggle-ddl-procs');
        const chevronEl = document.getElementById('ddl-procs-chevron');
        if (!section || !listEl) return;

        const ddlObjs = window.SQLMindMapWorkspace ?
            window.SQLMindMapWorkspace.extractDDLObjects(ddlText || '') :
            { views: [], procedures: [], ignoredRoutines: [] };

        const procs = (currentWorkspaceResult && currentWorkspaceResult.ddlObjects && currentWorkspaceResult.ddlObjects.procedures) ?
            currentWorkspaceResult.ddlObjects.procedures :
            (ddlObjs.procedures || []);
        if (countEl) countEl.textContent = String(procs.length);

        if (procs.length === 0) {
            section.style.display = 'none';
            listEl.innerHTML = '';
            return;
        }

        section.style.display = 'block';
        listEl.style.display = ddlProcsExpanded ? 'flex' : 'none';
        if (btnToggle) btnToggle.setAttribute('aria-expanded', ddlProcsExpanded ? 'true' : 'false');
        if (chevronEl) chevronEl.textContent = ddlProcsExpanded ? '\u2212' : '+';

        const includedSet = new Set(
            (currentWorkspaceResult && currentWorkspaceResult.includedProcKeys) ?
                currentWorkspaceResult.includedProcKeys :
                []
        );
        const hiddenUnrefSet = new Set(
            (!showUnreferencedDeps && currentWorkspaceResult && currentWorkspaceResult.unreferencedProcKeys) ?
                currentWorkspaceResult.unreferencedProcKeys :
                []
        );

        listEl.innerHTML = '';
        procs.forEach(p => {
            const isIncluded = includedSet.has(p.key);
            const isHiddenUnref = hiddenUnrefSet.has(p.key);
            const statusClass = isIncluded ? 'referenced' : (isHiddenUnref ? 'hidden-dep' : 'available');
            const statusLabel = isIncluded ? 'Active' : (isHiddenUnref ? 'Hidden' : 'Available');
            const writesLine = (p.writes && p.writes.length > 0) ?
                `<div class="ddl-proc-writes">Writes: ${escapeHTML(p.writes.join(', '))}</div>` :
                '';

            const card = document.createElement('div');
            card.className = 'ddl-view-card';
            card.innerHTML = `
                <div class="ddl-view-card-header">
                    <span class="ddl-proc-name">${escapeHTML(p.name)}</span>
                    <span class="ddl-view-status ${statusClass}">${statusLabel}</span>
                </div>
                ${writesLine}
                <pre class="ddl-view-sql">${escapeHTML(p.sql)}</pre>
            `;
            listEl.appendChild(card);
        });
    }

    function saveActiveQuery(openNextBlank) {
        const sqlEl = document.getElementById('sql-input');
        const nameEl = document.getElementById('active-query-name');
        const sqlText = sqlEl ? sqlEl.value : '';
        if (!sqlText.trim()) {
            setStatus('Enter SQL before saving a query.', 'error');
            return false;
        }

        let name = (nameEl && nameEl.value.trim()) ? nameEl.value.trim() : '';

        if (editingQueryId) {
            const existing = savedQueries.find(q => q.id === editingQueryId);
            if (existing) {
                existing.name = name || existing.name;
                existing.sql = sqlText;
            }
            editingQueryId = null;
        } else {
            const seq = nextQuerySeq++;
            if (!name) name = `Query ${seq}`;
            savedQueries.push({
                id: `q_${seq}`,
                name: name,
                sql: sqlText
            });
        }

        if (sqlEl) sqlEl.value = '';
        if (nameEl) nameEl.value = `Query ${nextQuerySeq}`;
        isQueryEditorOpen = !!openNextBlank;
        renderSavedQueriesList();
        runEngineSafe();
        if (openNextBlank && sqlEl) sqlEl.focus();
        return true;
    }

    const btnAddQuery = document.getElementById('btn-add-query');
    if (btnAddQuery) {
        btnAddQuery.addEventListener('click', () => {
            const sqlEl = document.getElementById('sql-input');
            const nameEl = document.getElementById('active-query-name');
            if (isQueryEditorOpen && sqlEl && sqlEl.value.trim()) {
                saveActiveQuery(true);
                return;
            }
            editingQueryId = null;
            isQueryEditorOpen = true;
            if (sqlEl) sqlEl.value = '';
            if (nameEl) nameEl.value = `Query ${nextQuerySeq}`;
            renderSavedQueriesList();
            if (sqlEl) sqlEl.focus();
        });
    }

    const btnSaveQuery = document.getElementById('btn-save-query');
    if (btnSaveQuery) {
        btnSaveQuery.addEventListener('click', () => {
            saveActiveQuery(false);
        });
    }

    const btnCancelQueryEdit = document.getElementById('btn-cancel-query-edit');
    if (btnCancelQueryEdit) {
        btnCancelQueryEdit.addEventListener('click', () => {
            editingQueryId = null;
            const sqlEl = document.getElementById('sql-input');
            const nameEl = document.getElementById('active-query-name');
            if (sqlEl) sqlEl.value = '';
            if (nameEl) nameEl.value = `Query ${nextQuerySeq}`;
            isQueryEditorOpen = savedQueries.length === 0;
            renderSavedQueriesList();
            runEngineSafe();
        });
    }

    const btnToggleDdlViews = document.getElementById('btn-toggle-ddl-views');
    if (btnToggleDdlViews) {
        btnToggleDdlViews.addEventListener('click', () => {
            ddlViewsExpanded = !ddlViewsExpanded;
            const ddlEl = document.getElementById('ddl-input');
            renderDDLViewsSection(ddlEl ? ddlEl.value : '');
        });
    }

    const btnToggleDdlProcs = document.getElementById('btn-toggle-ddl-procs');
    if (btnToggleDdlProcs) {
        btnToggleDdlProcs.addEventListener('click', () => {
            ddlProcsExpanded = !ddlProcsExpanded;
            const ddlEl = document.getElementById('ddl-input');
            renderDDLProcsSection(ddlEl ? ddlEl.value : '');
        });
    }

    function runEngineSafe() {
        try {
            setStatus('');

            const ddlEl = document.getElementById('ddl-input');
            const ddlText = ddlEl ? ddlEl.value : '';
            lastParsedDDLText = ddlText;

            const workspaceQueries = getWorkspaceQueriesForParse();
            if (window.SQLMindMapWorkspace) {
                const ws = window.SQLMindMapWorkspace.buildWorkspaceLineage(workspaceQueries, ddlText, {
                    includeUnreferencedDeps: showUnreferencedDeps
                });
                currentWorkspaceResult = ws;
                currentDDLSchemas = ws.ddlSchemas;
                currentAuditResult = ws.auditResult;
                updateAuditToolbarBadge(currentAuditResult);
                renderSavedQueriesList();
                renderDDLViewsSection(ddlText);
                renderDDLProcsSection(ddlText);
                renderMindMap(ws.parsedData, false);
            } else {
                const sqlEl = document.getElementById('sql-input');
                const sqlText = sqlEl ? sqlEl.value : '';
                const ddlSchemas = SQLMindMapParser.parseDDL(ddlText);
                const parsedData = SQLMindMapParser.parseSQL(sqlText, ddlSchemas);
                currentWorkspaceResult = null;
                currentDDLSchemas = ddlSchemas;
                currentAuditResult = window.SQLMindMapAudit ?
                    window.SQLMindMapAudit.auditSQL(sqlText, parsedData, ddlSchemas) :
                    null;
                updateAuditToolbarBadge(currentAuditResult);
                renderMindMap(parsedData, false);
            }
        } catch (err) {
            console.error('Parse failure:', err);
            setStatus(`Error: ${err.message || err.toString()}`, 'error');
        }
    }

    const exampleSelect = document.getElementById('example-select');
    if (exampleSelect) {
        const flatPresets = {};
        if (window.PRESET_QUERIES) {
            for (const [folder, queries] of Object.entries(window.PRESET_QUERIES)) {
                const optgroup = document.createElement('optgroup');
                optgroup.label = folder;
                queries.forEach(q => {
                    flatPresets[q.id] = q;
                    const option = document.createElement('option');
                    option.value = q.id;
                    option.textContent = q.name;
                    optgroup.appendChild(option);
                });
                exampleSelect.appendChild(optgroup);
            }
        }

        exampleSelect.addEventListener('change', (evt) => {
            const val = evt.target.value;
            let loadedName = 'Query 1';
            if (val === 'bom') {
                document.getElementById('ddl-input').value = BOM_EXAMPLE_DDL.trim();
                document.getElementById('sql-input').value = BOM_EXAMPLE_SQL.trim();
                loadedName = 'Weather Stations';
            } else if (val === 'ecom') {
                document.getElementById('ddl-input').value = ECOM_EXAMPLE_DDL.trim();
                document.getElementById('sql-input').value = ECOM_EXAMPLE_SQL.trim();
                loadedName = 'E-Commerce Margin';
            } else if (val === 'redundancy') {
                document.getElementById('ddl-input').value = REDUNDANCY_TEST_DDL.trim();
                document.getElementById('sql-input').value = REDUNDANCY_TEST_SQL.trim();
                loadedName = 'Redundancy Audit';
            } else if (flatPresets[val]) {
                const preset = flatPresets[val];
                const sharedDDL = (preset.schemaId && window.PRESET_SCHEMAS) ? window.PRESET_SCHEMAS[preset.schemaId] : '';
                document.getElementById('ddl-input').value = preset.ddlText !== undefined ? preset.ddlText : (sharedDDL || '');
                document.getElementById('sql-input').value = preset.sqlText;
                loadedName = preset.name || 'Query 1';
            }
            savedQueries = [];
            editingQueryId = null;
            nextQuerySeq = 1;
            isQueryEditorOpen = true;
            const activeNameEl = document.getElementById('active-query-name');
            if (activeNameEl) activeNameEl.value = loadedName;
            persistentNodePositions = {};
            entityCustomColors = {};
            hiddenNodeKeys.clear();
            updateHiddenNodesUI();
            runEngineSafe();
        });
    }


    // MERMAID EXPORT
    // ============================================================================
    function generateMermaid(parsedData) {
        if (!parsedData || !parsedData.tables) return '';

        let md = 'flowchart LR\n';

        md += '    classDef sourceTable fill:#F8FAFC,stroke:#CBD5E1,stroke-width:1px,color:#003366;\n';
        md += '    classDef cteNode fill:#F0FDF4,stroke:#BBF7D0,stroke-width:1px,color:#166534;\n';
        md += '    classDef viewNode fill:#F0FDFA,stroke:#5EEAD4,stroke-width:1.5px,color:#0F766E;\n';
        md += '    classDef tempTable fill:#FDF4FF,stroke:#F0ABFC,stroke-width:1px,color:#86198F;\n';
        md += '    classDef outputQuery fill:#FFF7ED,stroke:#FED7AA,stroke-width:2px,color:#9A3412;\n\n';

        const safeId = (name) => name.replace(/[^a-zA-Z0-9]/g, '_');

        Object.keys(parsedData.tables).forEach(key => {
            const t = parsedData.tables[key];
            const id = safeId(key);
            let shapeL = '(', shapeR = ')';
            let className = 'sourceTable';
            let label = t.name;

            if (t.type === 'cte') {
                className = 'cteNode';
            } else if (t.type === 'view') {
                className = 'viewNode';
            } else if (t.type === 'temp_table') {
                className = 'tempTable';
            } else if (t.type === 'output') {
                className = 'outputQuery';
                shapeL = '[['; shapeR = ']]';
                label = t.name || 'Final Query';
            } else {
                shapeL = '['; shapeR = ']';
            }

            md += `    ${id}${shapeL}"${label}"${shapeR}:::${className}\n`;
        });

        md += '\n';

        if (parsedData.flows) {
            parsedData.flows.forEach(flow => {
                const src = safeId(flow.source);
                const tgt = safeId(flow.target);
                if (flow.source !== flow.target) {
                    md += `    ${src} --> ${tgt}\n`;
                }
            });
        }

        return md;
    }

    const mermaidModal = document.getElementById('mermaid-modal');
    const btnOpenMermaid = document.getElementById('btn-open-mermaid-modal');
    const btnCloseMermaid = document.getElementById('btn-close-mermaid-modal');
    const btnCopyMermaid = document.getElementById('btn-copy-mermaid');
    const mermaidOutput = document.getElementById('mermaid-output');

    if (btnOpenMermaid) {
        btnOpenMermaid.addEventListener('click', () => {
            if (!currentParsedData) {
                alert('Please parse a query first!');
                return;
            }
            if (mermaidOutput) {
                mermaidOutput.value = generateMermaid(currentParsedData);
            }
            if (mermaidModal) mermaidModal.style.display = 'flex';
        });
    }

    const closeMermaid = () => {
        if (mermaidModal) mermaidModal.style.display = 'none';
    };

    if (btnCloseMermaid) btnCloseMermaid.addEventListener('click', closeMermaid);
    if (mermaidModal) {
        mermaidModal.addEventListener('click', (evt) => {
            if (evt.target === mermaidModal) closeMermaid();
        });
    }
    if (btnCopyMermaid) {
        btnCopyMermaid.addEventListener('click', () => {
            if (mermaidOutput && navigator.clipboard) {
                navigator.clipboard.writeText(mermaidOutput.value).then(() => {
                    const originalText = btnCopyMermaid.innerText;
                    btnCopyMermaid.innerText = 'Copied';
                    setTimeout(() => { btnCopyMermaid.innerText = originalText; }, 1500);
                });
            }
        });
    }


    const triggerParse = () => {
        persistentNodePositions = {};
        entityCustomColors = {};
        hiddenNodeKeys.clear();
        updateHiddenNodesUI();
        runEngineSafe();
    };

    const btnParse = document.getElementById('btn-parse-sql');
    if (btnParse) btnParse.addEventListener('click', triggerParse);

    ['sql-input', 'ddl-input'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('keydown', (evt) => {
                if ((evt.ctrlKey || evt.metaKey) && evt.key === 'Enter') {
                    evt.preventDefault();
                    triggerParse();
                }
            });
        }
    });

    const btnResetHidden = document.getElementById('btn-reset-hidden');
    if (btnResetHidden) btnResetHidden.addEventListener('click', () => {
        hiddenNodeKeys.clear();
        if (currentParsedData) {
            renderNativeSVGCanvas(currentParsedData, true);
        }
        updateHiddenNodesUI();
    });

    const btnFit = document.getElementById('btn-fit-view');
    if (btnFit) btnFit.addEventListener('click', () => {
        currentCanvasZoom = 1.0;
        currentCanvasPanX = 0;
        currentCanvasPanY = 0;
        updateViewportTransform();
    });

    const btnAutoLayout = document.getElementById('btn-auto-layout');
    if (btnAutoLayout) {
        btnAutoLayout.addEventListener('click', () => {
            if (currentParsedData && currentEngine === 'svg') {
                applySpaciousAutoLayout(currentParsedData);
            }
        });
    }

    const btnToggleUnrefDeps = document.getElementById('btn-toggle-unreferenced-deps');
    if (btnToggleUnrefDeps) {
        btnToggleUnrefDeps.addEventListener('click', () => {
            showUnreferencedDeps = !showUnreferencedDeps;
            btnToggleUnrefDeps.classList.toggle('active', showUnreferencedDeps);
            persistentNodePositions = {};
            runEngineSafe();
        });
    }

    const btnSaveConfig = document.getElementById('btn-save-config');
    if (btnSaveConfig) {
        btnSaveConfig.addEventListener('click', () => {
            const ddlEl = document.getElementById('ddl-input');
            const sqlEl = document.getElementById('sql-input');
            const activeNameEl = document.getElementById('active-query-name');
            const selectEl = document.getElementById('example-select');

            const configData = {
                version: "2.0",
                savedAt: new Date().toISOString(),
                ddlText: ddlEl ? ddlEl.value : '',
                sqlText: sqlEl ? sqlEl.value : '',
                activeQueryName: activeNameEl ? activeNameEl.value : 'Query 1',
                savedQueries: savedQueries || [],
                editingQueryId: editingQueryId || null,
                isQueryEditorOpen: isQueryEditorOpen,
                nodePositions: persistentNodePositions || {},
                customColors: entityCustomColors || {},
                hiddenNodes: Array.from(hiddenNodeKeys || []),
                spotlightEnabled: isSpotlightEnabled || false,
                cteJoinsVisible: showCteJoins || false,
                finalJoinsVisible: showFinalJoins || false,
                unreferencedDepsVisible: showUnreferencedDeps !== false,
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
            setStatus(`Saved ${a.download}`);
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
                    const activeNameEl = document.getElementById('active-query-name');
                    const selectEl = document.getElementById('example-select');

                    if (ddlEl && data.ddlText !== undefined) ddlEl.value = data.ddlText;
                    if (sqlEl && data.sqlText !== undefined) sqlEl.value = data.sqlText;
                    if (selectEl && data.selectedExample !== undefined) selectEl.value = data.selectedExample;

                    if (Array.isArray(data.savedQueries)) {
                        savedQueries = data.savedQueries.map((q, idx) => ({
                            id: q.id || `q_${idx + 1}`,
                            name: q.name || `Query ${idx + 1}`,
                            sql: q.sql || ''
                        }));
                        nextQuerySeq = savedQueries.length + 1;
                        editingQueryId = data.editingQueryId || null;
                        isQueryEditorOpen = data.isQueryEditorOpen !== undefined ? Boolean(data.isQueryEditorOpen) : (savedQueries.length === 0);
                        if (activeNameEl) activeNameEl.value = data.activeQueryName || `Query ${nextQuerySeq}`;
                    } else {
                        savedQueries = [];
                        nextQuerySeq = 1;
                        editingQueryId = null;
                        isQueryEditorOpen = true;
                        if (activeNameEl) activeNameEl.value = 'Query 1';
                    }

                    persistentNodePositions = data.nodePositions || {};
                    entityCustomColors = data.customColors || {};
                    hiddenNodeKeys.clear();
                    if (Array.isArray(data.hiddenNodes)) {
                        data.hiddenNodes.forEach(k => hiddenNodeKeys.add(k));
                    }
                    updateHiddenNodesUI();

                    if (data.spotlightEnabled !== undefined) {
                        isSpotlightEnabled = Boolean(data.spotlightEnabled);
                        const btnToggleSpot = document.getElementById('btn-toggle-spotlight');
                        if (btnToggleSpot) btnToggleSpot.classList.toggle('active', isSpotlightEnabled);
                    }

                    if (data.cteJoinsVisible !== undefined) {
                        showCteJoins = Boolean(data.cteJoinsVisible);
                        const btnToggleCte = document.getElementById('btn-toggle-cte-joins');
                        if (btnToggleCte) btnToggleCte.classList.toggle('active', showCteJoins);
                    }

                    if (data.finalJoinsVisible !== undefined) {
                        showFinalJoins = Boolean(data.finalJoinsVisible);
                        const btnToggleFinal = document.getElementById('btn-toggle-final-joins');
                        if (btnToggleFinal) btnToggleFinal.classList.toggle('active', showFinalJoins);
                    }

                    if (data.unreferencedDepsVisible !== undefined) {
                        showUnreferencedDeps = Boolean(data.unreferencedDepsVisible);
                        const btnUnref = document.getElementById('btn-toggle-unreferenced-deps');
                        if (btnUnref) btnUnref.classList.toggle('active', showUnreferencedDeps);
                    }

                    runEngineSafe();
                    setStatus(`Imported ${file.name}`);
                } catch (err) {
                    setStatus(`Invalid config file: ${err.message}`, 'error');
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
        const activeNameEl = document.getElementById('active-query-name');
        if (activeNameEl) activeNameEl.value = 'Query 1';
        const selectEl = document.getElementById('example-select');
        if (selectEl) selectEl.value = '';
        savedQueries = [];
        nextQuerySeq = 1;
        editingQueryId = null;
        isQueryEditorOpen = true;
        ddlViewsExpanded = false;
        ddlProcsExpanded = false;
        showUnreferencedDeps = true;
        const btnUnref = document.getElementById('btn-toggle-unreferenced-deps');
        if (btnUnref) btnUnref.classList.add('active');
        currentWorkspaceResult = null;
        persistentNodePositions = {};
        entityCustomColors = {};
        hiddenNodeKeys.clear();
        updateHiddenNodesUI();
        currentParsedData = null;
        currentAuditResult = null;
        currentDDLSchemas = {};
        updateAuditToolbarBadge(null);
        renderSavedQueriesList();
        renderDDLViewsSection('');
        renderDDLProcsSection('');
        const cyContainer = document.getElementById('cy-canvas');
        if (cyContainer) cyContainer.innerHTML = '';
        const emptyState = document.getElementById('canvas-empty-state');
        if (emptyState) emptyState.style.display = 'flex';
        const inspectorBox = document.getElementById('inspector-content');
        if (inspectorBox) {
            inspectorBox.innerHTML = `
                <div class="inspector-placeholder">
                    Select a node or edge to inspect columns, joins, and lineage.
                </div>
            `;
        }
        if (document.getElementById('stat-tables')) document.getElementById('stat-tables').textContent = '0';
        if (document.getElementById('stat-ctes')) document.getElementById('stat-ctes').textContent = '0';
        if (document.getElementById('stat-joins')) document.getElementById('stat-joins').textContent = '0';
        if (document.getElementById('stat-cols')) document.getElementById('stat-cols').textContent = '0';
        setStatus('');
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
    // QUERY AUDIT & OPTIMISATION MODAL CONTROLS
    // ============================================================================
    const optimizeModal = document.getElementById('optimize-modal');
    const btnOpenOptimize = document.getElementById('btn-open-optimize-modal');
    const btnCloseOptimize = document.getElementById('btn-close-optimize-modal');
    const btnCancelOptimize = document.getElementById('btn-cancel-optimize-modal');
    const btnCopyOptQuery = document.getElementById('btn-copy-opt-query');
    const btnApplyOptQuery = document.getElementById('btn-apply-opt-query');
    const chkAutoPruneCte = document.getElementById('chk-auto-prune-cte');
    const auditQuerySelect = document.getElementById('audit-query-select');
    let currentAuditCategory = 'all';
    let currentAuditUnitId = 'all';

    const AUDIT_CATEGORY_LABELS = {
        all: 'All Findings',
        cte: 'CTE & Unused Columns',
        scans: 'Duplicate Scans & Redundant Joins',
        diamond: 'Diamond Joins & Grain Re-Joins',
        sarg: 'SARGability & Index Seek Blockers',
        semantics: 'SQL Semantics & Schema Checks'
    };

    function focusTextareaLine(textarea, lineNum) {
        if (!textarea || !lineNum || lineNum < 1) return;
        const lines = textarea.value.split('\n');
        let charStart = 0;
        const targetIdx = Math.min(lines.length - 1, lineNum - 1);
        for (let i = 0; i < targetIdx; i++) {
            charStart += lines[i].length + 1;
        }
        const charEnd = charStart + (lines[targetIdx] ? lines[targetIdx].length : 0);
        textarea.focus();
        textarea.setSelectionRange(charStart, charEnd);
        const lineHeight = 19;
        textarea.scrollTop = Math.max(0, (targetIdx - 3) * lineHeight);
    }

    function renderAuditModal() {
        const ddlEl = document.getElementById('ddl-input');
        const ddlText = ddlEl ? ddlEl.value : '';
        const workspaceQueries = getWorkspaceQueriesForParse();

        let ws = currentWorkspaceResult;
        if (!ws && window.SQLMindMapWorkspace) {
            ws = window.SQLMindMapWorkspace.buildWorkspaceLineage(workspaceQueries, ddlText, {
                includeUnreferencedDeps: showUnreferencedDeps
            });
            currentWorkspaceResult = ws;
        }

        const units = (ws && Array.isArray(ws.units)) ? ws.units : [];
        if (auditQuerySelect) {
            if (units.length > 1) {
                auditQuerySelect.style.display = 'inline-block';
                const validIds = ['all', ...units.map(u => u.id)];
                if (!validIds.includes(currentAuditUnitId)) {
                    currentAuditUnitId = 'all';
                }
                let optsHtml = `<option value="all">All Queries (${units.length})</option>`;
                units.forEach(u => {
                    const cnt = u.audit ? u.audit.findings.length : 0;
                    const tag = u.kind === 'view' ? '[VIEW] ' : (u.kind === 'procedure' ? '[PROC] ' : '');
                    optsHtml += `<option value="${escapeHTML(u.id)}">${escapeHTML(tag + u.name)} (${cnt})</option>`;
                });
                auditQuerySelect.innerHTML = optsHtml;
                auditQuerySelect.value = currentAuditUnitId;
            } else {
                auditQuerySelect.style.display = 'none';
                currentAuditUnitId = units.length === 1 ? units[0].id : 'all';
            }
        }

        const selectedUnit = (currentAuditUnitId !== 'all') ? units.find(u => u.id === currentAuditUnitId) : null;
        const emptyAudit = {
            findings: [],
            byCategory: { cte: [], scans: [], diamond: [], sarg: [], semantics: [] },
            unusedCteCols: new Set(),
            deadCtes: new Set(),
            blocks: {}
        };
        const auditRes = selectedUnit ?
            (selectedUnit.audit || emptyAudit) :
            ((ws && ws.auditResult) ? ws.auditResult : (currentAuditResult || emptyAudit));

        if (!selectedUnit && ws && ws.auditResult) {
            currentAuditResult = ws.auditResult;
            updateAuditToolbarBadge(ws.auditResult);
        }

        // Update category badges
        const counts = {
            all: auditRes.findings.length,
            cte: auditRes.byCategory.cte.length,
            scans: auditRes.byCategory.scans.length,
            diamond: auditRes.byCategory.diamond.length,
            sarg: auditRes.byCategory.sarg.length,
            semantics: auditRes.byCategory.semantics.length
        };

        Object.keys(counts).forEach(cat => {
            const badge = document.getElementById(`badge-cat-${cat}`);
            if (badge) badge.textContent = String(counts[cat]);
        });

        document.querySelectorAll('.audit-cat-btn').forEach(btn => {
            const cat = btn.getAttribute('data-audit-cat');
            const badge = btn.querySelector('.opt-badge');
            if (cat === currentAuditCategory) {
                btn.classList.add('active');
                if (badge) badge.classList.add('active-badge');
            } else {
                btn.classList.remove('active');
                if (badge) badge.classList.remove('active-badge');
            }
        });

        // Render structured findings table
        const findingsContainer = document.getElementById('audit-findings-list');
        const activeFindings = currentAuditCategory === 'all' ?
            auditRes.findings :
            (auditRes.byCategory[currentAuditCategory] || []);
        const hasAnySql = units.length > 0 || workspaceQueries.length > 0;

        if (findingsContainer) {
            if (!hasAnySql) {
                findingsContainer.innerHTML = `<div class="audit-empty-banner" style="background: #F4F6F9; border-color: #CBD5E1; color: #546070;">Enter a SQL query in the editor to run diagnostics.</div>`;
            } else if (activeFindings.length === 0) {
                findingsContainer.innerHTML = `<div class="audit-empty-banner">No issues detected in ${escapeHTML(AUDIT_CATEGORY_LABELS[currentAuditCategory] || currentAuditCategory)}.</div>`;
            } else {
                let tblHtml = `
                    <table class="audit-table">
                        <thead>
                            <tr>
                                <th style="width: 84px;">Severity</th>
                                <th style="width: 210px;">Rule</th>
                                <th style="width: 160px;">Location</th>
                                <th>Finding &amp; Recommendation</th>
                            </tr>
                        </thead>
                        <tbody>
                `;
                activeFindings.forEach(f => {
                    const blockLabel = f.block === 'main_query_output' ? 'Final Query' : (f.block || 'Query');
                    const unitPrefix = (!selectedUnit && units.length > 1 && f.queryName) ? `${f.queryName} / ` : '';
                    tblHtml += `
                        <tr class="audit-finding-row" data-line="${f.line || 1}" title="Jump to line ${f.line || 1} in SQL output">
                            <td><span class="sev-pill sev-${escapeHTML(f.severity)}">${escapeHTML(f.severity)}</span></td>
                            <td style="font-weight: 700; color: #001F43;">${escapeHTML(f.rule)}</td>
                            <td style="font-family: var(--font-mono); font-size: 12px; color: #3D4A5C;">
                                ${escapeHTML(unitPrefix + blockLabel)}<br><span style="color: #546070;">Line ${f.line || 1}</span>
                            </td>
                            <td>
                                <div>${escapeHTML(f.message)}</div>
                                ${f.suggestion ? `<span class="audit-suggestion">${escapeHTML(f.suggestion)}</span>` : ''}
                            </td>
                        </tr>
                    `;
                });
                tblHtml += `</tbody></table>`;
                findingsContainer.innerHTML = tblHtml;

                findingsContainer.querySelectorAll('.audit-finding-row').forEach(row => {
                    row.addEventListener('click', () => {
                        if (units.length <= 1 || selectedUnit) {
                            const ln = parseInt(row.getAttribute('data-line'), 10);
                            const outputArea = document.getElementById('opt-query-output');
                            focusTextareaLine(outputArea, ln);
                        }
                    });
                });
            }
        }

        // Generate refactored / annotated SQL
        const autoPrune = chkAutoPruneCte ? chkAutoPruneCte.checked : true;
        let outputSql = '';
        if (selectedUnit && window.SQLMindMapAudit) {
            const genOne = window.SQLMindMapAudit.generateAuditedSQL(selectedUnit.auditSql, selectedUnit.audit, currentAuditCategory, autoPrune);
            outputSql = selectedUnit.header ? `${selectedUnit.header.header}\n${genOne.query}` : genOne.query;
        } else if (units.length === 1 && window.SQLMindMapAudit) {
            const onlyUnit = units[0];
            const genSingle = window.SQLMindMapAudit.generateAuditedSQL(onlyUnit.auditSql, onlyUnit.audit, currentAuditCategory, autoPrune);
            outputSql = onlyUnit.header ? `${onlyUnit.header.header}\n${genSingle.query}` : genSingle.query;
        } else if (units.length > 1 && window.SQLMindMapAudit) {
            outputSql = units.map(u => {
                const genU = window.SQLMindMapAudit.generateAuditedSQL(u.auditSql, u.audit, currentAuditCategory, autoPrune);
                const bodySql = u.header ? `${u.header.header}\n${genU.query}` : genU.query;
                return `-- ==== ${u.name} ====\n${bodySql}`;
            }).join('\n\n');
        }

        if (btnApplyOptQuery) {
            const canApply = (units.length === 1 && units[0].kind !== 'view' && units[0].kind !== 'procedure') ||
                (selectedUnit && selectedUnit.kind !== 'view' && selectedUnit.kind !== 'procedure');
            btnApplyOptQuery.disabled = !canApply;
            btnApplyOptQuery.title = canApply ?
                'Apply refactored SQL to editor' :
                ((selectedUnit && (selectedUnit.kind === 'view' || selectedUnit.kind === 'procedure')) ?
                    'DDL views and stored procedures are edited in the DDL Schema tab' :
                    'Select a specific query from the dropdown to apply changes');
        }

        const headerText = document.getElementById('opt-query-header-text');
        const outputArea = document.getElementById('opt-query-output');
        if (headerText) {
            const scopeLabel = selectedUnit ? selectedUnit.name : (units.length === 1 ? units[0].name : 'All Queries');
            headerText.textContent = `Refactored & Annotated SQL — ${scopeLabel} — ${AUDIT_CATEGORY_LABELS[currentAuditCategory] || 'Audit'} (${activeFindings.length})`;
        }
        if (outputArea) {
            outputArea.value = outputSql;
        }
    }

    if (btnOpenOptimize) {
        btnOpenOptimize.addEventListener('click', () => {
            renderAuditModal();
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

    document.querySelectorAll('.audit-cat-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const cat = btn.getAttribute('data-audit-cat') || 'all';
            currentAuditCategory = cat;
            renderAuditModal();
        });
    });

    if (auditQuerySelect) {
        auditQuerySelect.addEventListener('change', () => {
            currentAuditUnitId = auditQuerySelect.value || 'all';
            renderAuditModal();
        });
    }

    if (chkAutoPruneCte) {
        chkAutoPruneCte.addEventListener('change', () => {
            renderAuditModal();
        });
    }

    if (btnCopyOptQuery) {
        btnCopyOptQuery.addEventListener('click', () => {
            const outputArea = document.getElementById('opt-query-output');
            if (outputArea && navigator.clipboard) {
                navigator.clipboard.writeText(outputArea.value).then(() => {
                    const orig = btnCopyOptQuery.textContent;
                    btnCopyOptQuery.textContent = 'Copied';
                    setTimeout(() => { btnCopyOptQuery.textContent = orig; }, 1500);
                });
            }
        });
    }

    if (btnApplyOptQuery) {
        btnApplyOptQuery.addEventListener('click', () => {
            const outputArea = document.getElementById('opt-query-output');
            const sqlEl = document.getElementById('sql-input');
            if (!outputArea) return;

            const units = (currentWorkspaceResult && currentWorkspaceResult.units) ? currentWorkspaceResult.units : [];
            const targetId = (currentAuditUnitId !== 'all') ? currentAuditUnitId : (units.length === 1 ? units[0].id : null);

            if (targetId && targetId !== 'active_draft') {
                const savedTarget = savedQueries.find(q => q.id === targetId);
                if (savedTarget) {
                    savedTarget.sql = outputArea.value;
                }
                if (editingQueryId === targetId && sqlEl) {
                    sqlEl.value = outputArea.value;
                }
            } else if (sqlEl) {
                sqlEl.value = outputArea.value;
            }
            closeOptimizeModal();
            runEngineSafe();
        });
    }

    // Table Sources Report Modal Controls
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
            const combinedSql = getCombinedWorkspaceSQL();
            let dataForReport = currentParsedData;
            if (!dataForReport || !dataForReport.tables || Object.keys(dataForReport.tables).length === 0) {
                const ddlEl = document.getElementById('ddl-input');
                const ddlText = ddlEl ? ddlEl.value : '';
                if (window.SQLMindMapWorkspace) {
                    dataForReport = window.SQLMindMapWorkspace.buildWorkspaceLineage(getWorkspaceQueriesForParse(), ddlText, {
                        includeUnreferencedDeps: showUnreferencedDeps
                    }).parsedData;
                } else {
                    const ddlSchemas = SQLMindMapParser.parseDDL(ddlText);
                    dataForReport = SQLMindMapParser.parseSQL(combinedSql, ddlSchemas);
                }
            }

            cachedTableSourcesReport = generateTableSourcesReport(dataForReport, combinedSql);
            const reportHTML = renderTableSourcesReportHTML(cachedTableSourcesReport);

            const headerEl = document.getElementById('table-sources-header-text');
            if (headerEl) headerEl.textContent = 'Table Sources';
            if (btnCopyTableSources) btnCopyTableSources.style.display = 'inline-block';
            if (btnExportTableSourcesCSV) btnExportTableSourcesCSV.style.display = 'inline-block';

            const contentEl = document.getElementById('table-sources-report-content');
            if (contentEl) contentEl.innerHTML = reportHTML;

            if (tableSourcesModal) tableSourcesModal.style.display = 'flex';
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
                    const orig = btnCopyTableSources.textContent;
                    btnCopyTableSources.textContent = 'Copied';
                    setTimeout(() => { btnCopyTableSources.textContent = orig; }, 1500);
                });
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
        });
    }

    // Toolbar Toggles
    const btnToggleSpotlight = document.getElementById('btn-toggle-spotlight');
    if (btnToggleSpotlight) {
        btnToggleSpotlight.addEventListener('click', () => {
            isSpotlightEnabled = !isSpotlightEnabled;
            btnToggleSpotlight.classList.toggle('active', isSpotlightEnabled);
            if (!isSpotlightEnabled) {
                const cyContainer = document.getElementById('cy-canvas');
                if (cyContainer) {
                    cyContainer.querySelectorAll('.mindmap-node-group').forEach(node => {
                        node.style.opacity = '1.0';
                        node.style.filter = 'none';
                    });
                    cyContainer.querySelectorAll('.mindmap-edge-element').forEach(edge => {
                        edge.style.opacity = '1.0';
                        edge.style.strokeWidth = (edge.getAttribute('data-orig-stroke-width') || 2) + 'px';
                        edge.style.filter = 'none';
                    });
                }
            }
        });
    }

    const btnToggleCteJoins = document.getElementById('btn-toggle-cte-joins');
    if (btnToggleCteJoins) {
        btnToggleCteJoins.addEventListener('click', () => {
            showCteJoins = !showCteJoins;
            btnToggleCteJoins.classList.toggle('active', showCteJoins);
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }

    const btnToggleFinalJoins = document.getElementById('btn-toggle-final-joins');
    if (btnToggleFinalJoins) {
        btnToggleFinalJoins.addEventListener('click', () => {
            showFinalJoins = !showFinalJoins;
            btnToggleFinalJoins.classList.toggle('active', showFinalJoins);
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }

    const chkShowAllCols = document.getElementById('chk-show-all-cols');
    if (chkShowAllCols) {
        chkShowAllCols.addEventListener('change', () => {
            if (currentParsedData && currentEngine === 'svg') {
                renderNativeSVGCanvas(currentParsedData, true);
            }
        });
    }

    // Panel Resizing Splitters
    const splitterLeft = document.getElementById('splitter-left');
    const leftPanel = document.querySelector('.left-panel');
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
    const rightPanel = document.querySelector('.right-panel');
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

    // Bulk Script Processing
    function showModalReport(title, htmlContent) {
        const modal = document.getElementById('table-sources-modal');
        const header = document.getElementById('table-sources-header-text');
        const content = document.getElementById('table-sources-report-content');
        if (btnCopyTableSources) btnCopyTableSources.style.display = 'none';
        if (btnExportTableSourcesCSV) btnExportTableSourcesCSV.style.display = 'none';
        if (modal && header && content) {
            header.textContent = title;
            content.innerHTML = htmlContent;
            modal.style.display = 'flex';
        }
    }

    function renderDataDictionary(registry) {
        let html = '<div style="padding: 14px;">';
        Object.keys(registry.tables).sort().forEach(t => {
            const table = registry.tables[t];
            html += `<div style="margin-bottom: 16px; border: 1px solid #E2E8F0; border-radius: 4px; overflow: hidden;">`;
            html += `<div style="background: #F8FAFC; padding: 8px 12px; border-bottom: 1px solid #E2E8F0;">`;
            html += `<strong style="font-family: monospace; color: #0F172A; font-size: 13px;">${escapeHTML(table.name)}</strong>`;
            if (table.description) {
                html += `<div style="margin-top: 2px; font-size: 12px; color: #475569;">${escapeHTML(table.description)}</div>`;
            }
            html += `</div>`;

            html += `<table class="bom-table" style="margin-bottom: 0;">`;
            html += `<tr><th>Column</th><th>Type</th><th>Constraints</th></tr>`;

            table.columns.forEach(col => {
                const constraints = [];
                if (col.isPK) constraints.push(col.isCompositePK ? 'PK (Comp)' : 'PK');
                if (col.isFK) constraints.push(`FK -> ${escapeHTML(col.references)}`);

                html += `<tr>`;
                html += `<td><strong>${escapeHTML(col.name)}</strong></td>`;
                html += `<td style="font-family: monospace;">${escapeHTML(col.type)}</td>`;
                html += `<td>${constraints.join(', ') || '-'}</td>`;
                html += `</tr>`;
            });
            html += `</table></div>`;
        });
        html += '</div>';
        showModalReport('Data Dictionary', html);
    }

    function renderImpactAnalysis(registry) {
        const impactMap = {};
        registry.flows.forEach(f => {
            if (!impactMap[f.source]) impactMap[f.source] = [];
            impactMap[f.source].push({ target: f.target, type: f.flowType });
        });

        let html = '<div style="padding: 14px;">';
        const sortedSources = Object.keys(impactMap).sort((a, b) => impactMap[b].length - impactMap[a].length);

        if (sortedSources.length === 0) {
            html += '<p style="color: #64748B;">No downstream dependencies detected.</p>';
        } else {
            html += `<table class="bom-table">`;
            html += `<tr><th>Source</th><th>Dependents</th><th>Downstream Objects</th></tr>`;

            sortedSources.forEach(src => {
                const targets = impactMap[src];
                html += `<tr>`;
                html += `<td><strong>${escapeHTML(src)}</strong></td>`;
                html += `<td>${targets.length}</td>`;
                html += `<td>`;
                targets.forEach(t => {
                    html += `<div>${escapeHTML(t.target)} <span style="font-size: 11px; color: #64748B;">(${escapeHTML(t.type)})</span></div>`;
                });
                html += `</td>`;
                html += `</tr>`;
            });
            html += `</table>`;
        }
        html += '</div>';
        showModalReport('Impact Analysis', html);
    }

    function renderExplorerTree(registry, filterText = '') {
        const tree = document.getElementById('explorer-tree');
        if (!tree) return;

        let html = '';
        const filter = filterText.toLowerCase();

        const renderSection = (title, items) => {
            if (!items) return '';
            const filtered = Object.values(items).filter(item => item.name.toLowerCase().includes(filter));
            if (filtered.length === 0) return '';

            let secHTML = `<div class="explorer-section-header">${title} (${filtered.length})</div>`;
            filtered.forEach(item => {
                secHTML += `<div class="explorer-item" data-type="${escapeHTML(item.type || 'table')}" data-name="${escapeHTML(item.name)}">${escapeHTML(item.name)}</div>`;
            });
            return secHTML;
        };

        html += renderSection('Tables', registry.tables);
        html += renderSection('Views', registry.views);
        html += renderSection('Procedures', registry.procedures);
        html += renderSection('Functions', registry.functions);

        if (!html) html = '<div style="color: #94A3B8; padding: 6px;">No matching objects.</div>';
        tree.innerHTML = html;

        tree.querySelectorAll('.explorer-item').forEach(el => {
            el.addEventListener('click', () => {
                tree.querySelectorAll('.explorer-item').forEach(e => e.classList.remove('selected'));
                el.classList.add('selected');

                const type = el.getAttribute('data-type');
                const name = el.getAttribute('data-name');

                let dataToRender = null;
                if (type === 'view' && registry.views[name]) {
                    dataToRender = registry.views[name].parsedData;
                } else if (type === 'procedure' && registry.procedures[name]) {
                    dataToRender = registry.procedures[name].parsedData;
                } else if (type === 'function' && registry.functions && registry.functions[name]) {
                    dataToRender = registry.functions[name].parsedData;
                }

                if (dataToRender) {
                    persistentNodePositions = {};
                    renderMindMap(dataToRender, false);
                    setStatus('');
                } else if (registry.tables[name]) {
                    populateNodeInspector(Object.assign({ type: 'table' }, registry.tables[name]), name);
                }
            });
        });
    }

    function handleBulkFileUpload(file) {
        if (!file || !file.name.endsWith('.sql')) {
            setStatus('Select a .sql file.', 'error');
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const fileContent = e.target.result;
            try {
                const statements = SQLMindMapParser.splitBulkScript ? SQLMindMapParser.splitBulkScript(fileContent) : [];
                const registry = SQLMindMapParser.processBulkScript(statements);
                currentBulkRegistry = registry;
                setStatus(`${file.name}: ${Object.keys(registry.tables).length} tables, ${Object.keys(registry.views).length} views, ${Object.keys(registry.procedures).length} procedures`);

                const explorerSidebar = document.getElementById('bulk-explorer-sidebar');
                if (explorerSidebar) {
                    explorerSidebar.style.display = 'flex';

                    let actionArea = document.getElementById('bulk-action-area');
                    let btnDict = document.getElementById('bulk-btn-dict');
                    let btnImpact = document.getElementById('bulk-btn-impact');
                    if (!actionArea) {
                        actionArea = document.createElement('div');
                        actionArea.id = 'bulk-action-area';
                        actionArea.style.cssText = 'display: flex; gap: 6px; margin-bottom: 8px;';

                        btnDict = document.createElement('button');
                        btnDict.id = 'bulk-btn-dict';
                        btnDict.type = 'button';
                        btnDict.className = 'toolbar-btn';
                        btnDict.style.flex = '1';
                        btnDict.textContent = 'Data Dictionary';

                        btnImpact = document.createElement('button');
                        btnImpact.id = 'bulk-btn-impact';
                        btnImpact.type = 'button';
                        btnImpact.className = 'toolbar-btn';
                        btnImpact.style.flex = '1';
                        btnImpact.textContent = 'Impact Analysis';

                        actionArea.appendChild(btnDict);
                        actionArea.appendChild(btnImpact);

                        const searchInput = document.getElementById('bulk-search');
                        searchInput.parentNode.insertBefore(actionArea, searchInput.nextSibling);
                    }
                    if (btnDict) btnDict.onclick = () => renderDataDictionary(currentBulkRegistry);
                    if (btnImpact) btnImpact.onclick = () => renderImpactAnalysis(currentBulkRegistry);
                }

                renderExplorerTree(currentBulkRegistry);

                const searchInput = document.getElementById('bulk-search');
                if (searchInput) {
                    searchInput.oninput = (ev) => {
                        renderExplorerTree(currentBulkRegistry, ev.target.value);
                    };
                }
            } catch (err) {
                setStatus(`Bulk parse error: ${err.message}`, 'error');
            }
        };
        reader.onerror = () => {
            setStatus('Failed to read file.', 'error');
        };
        reader.readAsText(file);
    }

    // Mode Toggle
    const btnModeSingle = document.getElementById('btn-mode-single');
    const btnModeBulk = document.getElementById('btn-mode-bulk');
    const singleQueryContainer = document.getElementById('single-query-container');
    const bulkDatabaseContainer = document.getElementById('bulk-database-container');

    if (btnModeSingle && btnModeBulk) {
        btnModeSingle.addEventListener('click', () => {
            btnModeSingle.classList.add('active');
            btnModeBulk.classList.remove('active');
            singleQueryContainer.style.display = 'flex';
            bulkDatabaseContainer.style.display = 'none';
        });

        btnModeBulk.addEventListener('click', () => {
            btnModeBulk.classList.add('active');
            btnModeSingle.classList.remove('active');
            singleQueryContainer.style.display = 'none';
            bulkDatabaseContainer.style.display = 'flex';
        });
    }

    // Bulk File Upload Zone
    const bulkUploadZone = document.getElementById('bulk-upload-zone');
    const bulkFileInput = document.getElementById('bulk-file-input');

    if (bulkUploadZone && bulkFileInput) {
        bulkUploadZone.addEventListener('click', () => bulkFileInput.click());

        bulkUploadZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            bulkUploadZone.style.borderColor = '#1D4ED8';
        });

        bulkUploadZone.addEventListener('dragleave', () => {
            bulkUploadZone.style.borderColor = '#94A3B8';
        });

        bulkUploadZone.addEventListener('drop', (e) => {
            e.preventDefault();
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

    // Native SVG & PNG Export
    function serializeDiagramSVG() {
        const svgEl = document.querySelector('#cy-canvas svg');
        const viewport = document.getElementById('svg-viewport-group');
        if (!svgEl || !viewport) return null;

        const bbox = viewport.getBBox();
        const pad = 32;
        const width = Math.max(400, Math.ceil(bbox.width + pad * 2));
        const height = Math.max(300, Math.ceil(bbox.height + pad * 2));

        const clone = svgEl.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        clone.setAttribute('width', String(width));
        clone.setAttribute('height', String(height));
        clone.setAttribute('viewBox', `${bbox.x - pad} ${bbox.y - pad} ${width} ${height}`);

        const cloneVp = clone.querySelector('#svg-viewport-group');
        if (cloneVp) cloneVp.removeAttribute('transform');

        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        bg.setAttribute('x', String(bbox.x - pad));
        bg.setAttribute('y', String(bbox.y - pad));
        bg.setAttribute('width', String(width));
        bg.setAttribute('height', String(height));
        bg.setAttribute('fill', '#FFFFFF');
        clone.insertBefore(bg, clone.firstChild);

        const serializer = new XMLSerializer();
        return { svgString: serializer.serializeToString(clone), width, height };
    }

    const btnExportSvg = document.getElementById('btn-export-svg');
    if (btnExportSvg) {
        btnExportSvg.addEventListener('click', () => {
            const exported = serializeDiagramSVG();
            if (!exported) return;
            const blob = new Blob([exported.svgString], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'sql-mind-map.svg';
            a.click();
            URL.revokeObjectURL(url);
        });
    }

    const btnExportPng = document.getElementById('btn-export-png');
    if (btnExportPng) {
        btnExportPng.addEventListener('click', () => {
            const exported = serializeDiagramSVG();
            if (!exported) return;
            const blob = new Blob([exported.svgString], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
                const scale = 2;
                const canvas = document.createElement('canvas');
                canvas.width = exported.width * scale;
                canvas.height = exported.height * scale;
                const ctx = canvas.getContext('2d');
                ctx.scale(scale, scale);
                ctx.drawImage(img, 0, 0);
                URL.revokeObjectURL(url);
                const a = document.createElement('a');
                a.href = canvas.toDataURL('image/png');
                a.download = 'sql-mind-map.png';
                a.click();
            };
            img.src = url;
        });
    }

    // Initial render
    const ddlInput = document.getElementById('ddl-input');
    const sqlInput = document.getElementById('sql-input');
    const activeNameInput = document.getElementById('active-query-name');
    if (ddlInput) ddlInput.value = BOM_EXAMPLE_DDL.trim();
    if (sqlInput) sqlInput.value = BOM_EXAMPLE_SQL.trim();
    if (activeNameInput) activeNameInput.value = 'Weather Stations';
    persistentNodePositions = {};
    runEngineSafe();
});
