WITH station_monthly_stats AS (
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
ORDER BY sms.total_monthly_rain DESC;
