import React, { useEffect, useState, useCallback } from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    CartesianGrid,
    PieChart,
    Pie,
    Cell,
    Legend,
    AreaChart,
    Area,
    RadarChart,
    PolarGrid,
    PolarAngleAxis,
    PolarRadiusAxis,
    Radar
} from "recharts";
import {
    Radio,
    Loader2,
    BarChart3,
    PieChart as PieChartIcon,
    TrendingUp,
    Newspaper,
    Tags,
    Layers,
    AlertTriangle,
    RefreshCw,
    ArrowRight
} from "lucide-react";
import { api } from "../api/client";

const CHART_COLORS = [
    "#2563eb",
    "#059669",
    "#7c3aed",
    "#d97706",
    "#0891b2",
    "#e11d48",
    "#4f46e5",
    "#64748b"
];

function truncate(text, max = 28) {
    if (!text) return "";
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function CustomBarTooltip({ active, payload }) {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    return (
        <div
            style={{
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                borderRadius: 10,
                padding: "12px 14px",
                maxWidth: 320,
                boxShadow: "0 8px 20px rgba(15,23,42,0.12)"
            }}
        >
            <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>
                {item.labelName}
            </div>
            <div style={{ fontSize: "0.8rem", color: "#475569", marginBottom: 8, lineHeight: 1.45 }}>
                {item.labelDescription}
            </div>
            <div style={{ fontSize: "0.82rem", color: "#0f172a", display: "flex", gap: 14 }}>
                <span>
                    <strong>{item.totalOccurrences}</strong> occurrences
                </span>
                <span>
                    <strong>{item.newsletterCount}</strong> newsletters
                </span>
                <span>
                    <strong>{item.sharePercent}%</strong> share
                </span>
            </div>
        </div>
    );
}

export default function SourceAnalyticsPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [resources, setResources] = useState([]);
    const [loadingSources, setLoadingSources] = useState(true);
    const [selectedSourceId, setSelectedSourceId] = useState(null);

    const [analytics, setAnalytics] = useState(null);
    const [loadingAnalytics, setLoadingAnalytics] = useState(false);
    const [error, setError] = useState(null);
    const [thirdChartMode, setThirdChartMode] = useState("timeline"); // "timeline" | "radar"

    const fetchSourceAnalytics = useCallback(async (resourceId) => {
        setSelectedSourceId(resourceId);
        setLoadingAnalytics(true);
        setError(null);
        setAnalytics(null);

        try {
            const data = await api.getResourceAnalytics(resourceId);
            setAnalytics(data);
            // Automatically pick radar if there is only 1 date bucket, while still allowing manual toggle
            if (data.charts.timeline.length <= 1 && data.charts.coverageComparison.length >= 3) {
                setThirdChartMode("radar");
            } else {
                setThirdChartMode("timeline");
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setLoadingAnalytics(false);
        }
    }, []);

    const loadResources = useCallback(async () => {
        setLoadingSources(true);
        setError(null);
        try {
            const res = await api.getResources();
            const list = res.resources || [];
            setResources(list);

            const paramId = Number(searchParams.get("resourceId"));
            if (Number.isInteger(paramId) && list.some((r) => r.id === paramId)) {
                fetchSourceAnalytics(paramId);
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setLoadingSources(false);
        }
    }, [searchParams, fetchSourceAnalytics]);

    useEffect(() => {
        loadResources();
    }, [loadResources]);

    const handleSelectSource = (resourceId) => {
        setSearchParams({ resourceId: String(resourceId) });
        fetchSourceAnalytics(resourceId);
    };

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Source Trend Analytics</h1>
                    <p className="page-subtitle">
                        Select a newsletter source below to analyze its technology development directions using ResourceLabel occurrence intelligence across three visualizations.
                    </p>
                </div>
                <div className="header-actions">
                    <button
                        className="btn btn-secondary"
                        onClick={() =>
                            selectedSourceId
                                ? fetchSourceAnalytics(selectedSourceId)
                                : loadResources()
                        }
                    >
                        <RefreshCw size={15} /> Refresh
                    </button>
                </div>
            </div>

            {/* Source Selector Cards */}
            {loadingSources ? (
                <div className="loading-panel">
                    <Loader2 size={24} className="spin" color="#2563eb" />
                    <span>Loading newsletter sources…</span>
                </div>
            ) : (
                <div className="source-selector-grid">
                    {resources.map((src) => {
                        const isSelected = selectedSourceId === src.id;
                        return (
                            <button
                                key={src.id}
                                type="button"
                                className={`source-tab-card ${isSelected ? "selected" : ""}`}
                                onClick={() => handleSelectSource(src.id)}
                            >
                                <div className="source-tab-header">
                                    <div>
                                        <div className="source-name">{src.name}</div>
                                        <div className="source-email mono">{src.sourceEmail}</div>
                                    </div>
                                    <span
                                        className="status-badge"
                                        style={{
                                            background: isSelected ? "#2563eb" : "#f1f5f9",
                                            color: isSelected ? "#ffffff" : "#475569"
                                        }}
                                    >
                                        <Radio size={12} />
                                        {isSelected ? "Selected" : "Analyze"}
                                    </span>
                                </div>
                                <div className="source-stats-row">
                                    <span>
                                        <strong>{src.totalNewsletters}</strong> newsletters
                                    </span>
                                    <span>
                                        <strong>{src.processedNewsletters}</strong> processed
                                    </span>
                                    <span>
                                        <strong>{src.uniqueLabels}</strong> labels
                                    </span>
                                    <span>
                                        <strong>{src.totalOccurrences}</strong> occurrences
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Prompt when no source selected yet */}
            {!loadingSources && !selectedSourceId && !error && (
                <div className="empty-state">
                    <BarChart3 size={34} color="#2563eb" />
                    <h3>Select a newsletter source to inspect its tech trends</h3>
                    <p style={{ fontSize: "0.9rem", maxWidth: 480 }}>
                        Click one of the source cards above to load horizontal bar, pie distribution, and trend momentum charts powered by the ResourceLabel table.
                    </p>
                </div>
            )}

            {/* Explicit Loading State on Source Click */}
            {loadingAnalytics && (
                <div>
                    <div className="loading-panel" style={{ padding: "40px 24px" }}>
                        <Loader2 size={30} className="spin" color="#2563eb" />
                        <div>
                            <strong>Loading source trend analytics…</strong>
                            <p style={{ fontSize: "0.85rem", marginTop: 4 }}>
                                Querying ResourceLabel occurrence distributions and building charts.
                            </p>
                        </div>
                    </div>
                    <div className="skeleton-grid">
                        <div className="skeleton-box" />
                        <div className="skeleton-box" />
                    </div>
                </div>
            )}

            {/* Error State */}
            {error && !loadingAnalytics && (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load analytics</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                </div>
            )}

            {/* Source Analytics Visualizations */}
            {analytics && !loadingAnalytics && (
                <div>
                    {/* Source KPIs */}
                    <div className="kpi-grid">
                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Newsletters</span>
                                <div className="kpi-icon blue">
                                    <Newspaper size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.totalNewsletters}</div>
                            <div className="kpi-meta">
                                <strong>{analytics.kpis.processedNewsletters}</strong> processed ·{" "}
                                <strong>{analytics.kpis.unprocessedNewsletters}</strong> pending
                            </div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Unique Tech Labels</span>
                                <div className="kpi-icon indigo">
                                    <Tags size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.uniqueLabels}</div>
                            <div className="kpi-meta">Distinct directions in {analytics.resource.name}</div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Total Occurrences</span>
                                <div className="kpi-icon emerald">
                                    <TrendingUp size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.totalOccurrences}</div>
                            <div className="kpi-meta">Sum of ResourceLabel occurrence counts</div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Avg Signals / Issue</span>
                                <div className="kpi-icon amber">
                                    <Layers size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.avgOccurrencesPerNewsletter}</div>
                            <div className="kpi-meta">Average label occurrences per processed issue</div>
                        </div>
                    </div>

                    {analytics.allLabels.length === 0 ? (
                        <div className="empty-state">
                            <Tags size={30} color="#64748b" />
                            <h3>No processed label data for {analytics.resource.name} yet</h3>
                            <p style={{ fontSize: "0.88rem", maxWidth: 460 }}>
                                Once newsletters from this source are processed by the Gemini pipeline, their extracted ResourceLabel trends will appear here.
                            </p>
                            <Link
                                to={`/newsletters?processed=false&resourceId=${analytics.resource.id}`}
                                className="btn btn-primary"
                                style={{ marginTop: 8 }}
                            >
                                Process Unprocessed Issues <ArrowRight size={15} />
                            </Link>
                        </div>
                    ) : (
                        <>
                            {/* Visualizations 1 & 2: Horizontal Bar Chart + Pie Chart */}
                            <div className="charts-grid-2">
                                {/* Chart 1: Horizontal Bar Chart */}
                                <div className="card card-padded">
                                    <div className="card-header">
                                        <div>
                                            <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <BarChart3 size={18} color="#2563eb" />
                                                Top Tech Directions (Horizontal Bar)
                                            </h2>
                                            <p className="card-subtitle">
                                                Ranked by total section occurrences in {analytics.resource.name}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="chart-box-tall">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <BarChart
                                                data={analytics.charts.horizontalBar}
                                                layout="vertical"
                                                margin={{ top: 8, right: 24, left: 10, bottom: 8 }}
                                            >
                                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                                                <XAxis
                                                    type="number"
                                                    allowDecimals={false}
                                                    tick={{ fontSize: 12, fill: "#64748b" }}
                                                />
                                                <YAxis
                                                    type="category"
                                                    dataKey="labelName"
                                                    width={180}
                                                    tickFormatter={(v) => truncate(v, 24)}
                                                    tick={{ fontSize: 12, fill: "#334155", fontWeight: 500 }}
                                                />
                                                <Tooltip content={<CustomBarTooltip />} />
                                                <Bar
                                                    dataKey="totalOccurrences"
                                                    name="Occurrences"
                                                    radius={[0, 6, 6, 0]}
                                                    barSize={20}
                                                >
                                                    {analytics.charts.horizontalBar.map((entry, idx) => (
                                                        <Cell
                                                            key={entry.labelId}
                                                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                                                        />
                                                    ))}
                                                </Bar>
                                            </BarChart>
                                        </ResponsiveContainer>
                                    </div>
                                </div>

                                {/* Chart 2: Pie / Donut Chart */}
                                <div className="card card-padded">
                                    <div className="card-header">
                                        <div>
                                            <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <PieChartIcon size={18} color="#7c3aed" />
                                                Topic Share Distribution (Pie Chart)
                                            </h2>
                                            <p className="card-subtitle">
                                                Proportional share of development directions across this source
                                            </p>
                                        </div>
                                    </div>
                                    <div className="chart-box-tall">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <PieChart>
                                                <Pie
                                                    data={analytics.charts.pieDistribution}
                                                    dataKey="value"
                                                    nameKey="name"
                                                    cx="50%"
                                                    cy="45%"
                                                    innerRadius={62}
                                                    outerRadius={112}
                                                    paddingAngle={2.5}
                                                >
                                                    {analytics.charts.pieDistribution.map((entry, idx) => (
                                                        <Cell
                                                            key={entry.name}
                                                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                                                        />
                                                    ))}
                                                </Pie>
                                                <Tooltip
                                                    contentStyle={{
                                                        borderRadius: 10,
                                                        border: "1px solid #e2e8f0",
                                                        boxShadow: "0 6px 18px rgba(15,23,42,0.08)"
                                                    }}
                                                    formatter={(value, name, props) => [
                                                        `${value} occurrences (${props.payload.sharePercent}%)`,
                                                        name
                                                    ]}
                                                />
                                                <Legend
                                                    verticalAlign="bottom"
                                                    height={62}
                                                    formatter={(value) => truncate(value, 24)}
                                                    wrapperStyle={{ fontSize: "12px" }}
                                                />
                                            </PieChart>
                                        </ResponsiveContainer>
                                    </div>
                                </div>
                            </div>

                            {/* Visualization 3: Trend Momentum Area Chart / Coverage Radar Chart */}
                            <div className="card card-padded" style={{ marginBottom: 22 }}>
                                <div className="card-header">
                                    <div>
                                        <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                            <TrendingUp size={18} color="#059669" />
                                            {thirdChartMode === "timeline"
                                                ? "Trend Activity Over Time (Area Chart)"
                                                : "Trend Depth vs. Newsletter Reach (Radar Chart)"}
                                        </h2>
                                        <p className="card-subtitle">
                                            {thirdChartMode === "timeline"
                                                ? "Tracks total trend occurrences and unique development directions across newsletter dates"
                                                : "Compares total section occurrences against distinct newsletter mentions for top labels"}
                                        </p>
                                    </div>
                                    <div className="filter-group">
                                        <button
                                            type="button"
                                            className={`filter-pill ${thirdChartMode === "timeline" ? "active" : ""}`}
                                            onClick={() => setThirdChartMode("timeline")}
                                        >
                                            Timeline Area
                                        </button>
                                        <button
                                            type="button"
                                            className={`filter-pill ${thirdChartMode === "radar" ? "active" : ""}`}
                                            onClick={() => setThirdChartMode("radar")}
                                        >
                                            Coverage Radar
                                        </button>
                                    </div>
                                </div>

                                <div className="chart-box">
                                    {thirdChartMode === "timeline" ? (
                                        <ResponsiveContainer width="100%" height="100%">
                                            <AreaChart
                                                data={analytics.charts.timeline}
                                                margin={{ top: 10, right: 24, left: 0, bottom: 8 }}
                                            >
                                                <defs>
                                                    <linearGradient id="srcOccGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="5%" stopColor="#059669" stopOpacity={0.3} />
                                                        <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                                                    </linearGradient>
                                                    <linearGradient id="srcLblGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="5%" stopColor="#7c3aed" stopOpacity={0.25} />
                                                        <stop offset="95%" stopColor="#7c3aed" stopOpacity={0.02} />
                                                    </linearGradient>
                                                </defs>
                                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                                <XAxis dataKey="date" tick={{ fontSize: 12, fill: "#64748b" }} />
                                                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#64748b" }} />
                                                <Tooltip
                                                    contentStyle={{
                                                        borderRadius: 10,
                                                        border: "1px solid #e2e8f0",
                                                        boxShadow: "0 6px 18px rgba(15,23,42,0.08)"
                                                    }}
                                                />
                                                <Legend />
                                                <Area
                                                    type="monotone"
                                                    dataKey="totalOccurrences"
                                                    name="Total Occurrences"
                                                    stroke="#059669"
                                                    strokeWidth={2.5}
                                                    fill="url(#srcOccGrad)"
                                                />
                                                <Area
                                                    type="monotone"
                                                    dataKey="uniqueLabels"
                                                    name="Unique Labels"
                                                    stroke="#7c3aed"
                                                    strokeWidth={2.2}
                                                    fill="url(#srcLblGrad)"
                                                />
                                            </AreaChart>
                                        </ResponsiveContainer>
                                    ) : (
                                        <ResponsiveContainer width="100%" height="100%">
                                            <RadarChart
                                                cx="50%"
                                                cy="50%"
                                                outerRadius="72%"
                                                data={analytics.charts.coverageComparison}
                                            >
                                                <PolarGrid stroke="#e2e8f0" />
                                                <PolarAngleAxis
                                                    dataKey="shortName"
                                                    tick={{ fontSize: 12, fill: "#334155" }}
                                                />
                                                <PolarRadiusAxis
                                                    allowDecimals={false}
                                                    tick={{ fontSize: 11, fill: "#64748b" }}
                                                />
                                                <Radar
                                                    name="Total Occurrences"
                                                    dataKey="occurrences"
                                                    stroke="#2563eb"
                                                    fill="#2563eb"
                                                    fillOpacity={0.28}
                                                />
                                                <Radar
                                                    name="Distinct Newsletters"
                                                    dataKey="newsletters"
                                                    stroke="#059669"
                                                    fill="#059669"
                                                    fillOpacity={0.25}
                                                />
                                                <Legend />
                                                <Tooltip
                                                    contentStyle={{
                                                        borderRadius: 10,
                                                        border: "1px solid #e2e8f0"
                                                    }}
                                                />
                                            </RadarChart>
                                        </ResponsiveContainer>
                                    )}
                                </div>
                            </div>

                            {/* Detailed Label Breakdown Table */}
                            <div className="card card-padded">
                                <div className="card-header">
                                    <div>
                                        <h2 className="card-title">All Tracked Labels for {analytics.resource.name}</h2>
                                        <p className="card-subtitle">
                                            Complete breakdown from ResourceLabel ordered by occurrence frequency
                                        </p>
                                    </div>
                                </div>

                                <div className="data-table-wrap">
                                    <table className="data-table">
                                        <thead>
                                            <tr>
                                                <th>Label Name</th>
                                                <th>Description</th>
                                                <th>Occurrences</th>
                                                <th>Newsletters</th>
                                                <th>Share</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {analytics.allLabels.map((lbl) => (
                                                <tr key={lbl.labelId}>
                                                    <td style={{ minWidth: 200 }}>
                                                        <strong>{lbl.labelName}</strong>
                                                    </td>
                                                    <td>{lbl.labelDescription}</td>
                                                    <td className="mono" style={{ fontWeight: 700, color: "#2563eb" }}>
                                                        {lbl.totalOccurrences}
                                                    </td>
                                                    <td className="mono">{lbl.newsletterCount}</td>
                                                    <td className="mono">{lbl.sharePercent}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
