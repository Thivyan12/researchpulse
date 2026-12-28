import React, { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
    Activity,
    LayoutDashboard,
    BarChart3,
    Newspaper,
    Tags,
    Menu,
    X
} from "lucide-react";

const NAV_ITEMS = [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/sources", label: "Source Analytics", icon: BarChart3 },
    { to: "/newsletters", label: "Newsletters", icon: Newspaper },
    { to: "/labels", label: "Labels Taxonomy", icon: Tags }
];

export default function Layout() {
    const [mobileOpen, setMobileOpen] = useState(false);

    return (
        <>
            <header className="mobile-header">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div className="brand-mark" style={{ width: 32, height: 32 }}>
                        <Activity size={18} />
                    </div>
                    <span className="brand-title">ResearchPulse</span>
                </div>
                <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ color: "#fff" }}
                    onClick={() => setMobileOpen((prev) => !prev)}
                    aria-label="Toggle navigation"
                >
                    {mobileOpen ? <X size={20} /> : <Menu size={20} />}
                </button>
            </header>

            <div className="app-shell">
                <aside className={`sidebar ${mobileOpen ? "open" : ""}`}>
                    <div className="sidebar-brand">
                        <div className="brand-mark">
                            <Activity size={20} strokeWidth={2.4} />
                        </div>
                        <div>
                            <div className="brand-title">ResearchPulse</div>
                            <div className="brand-subtitle">AI Trend Intelligence</div>
                        </div>
                    </div>

                    <nav className="sidebar-nav">
                        <div className="nav-section-label">Intelligence Modules</div>
                        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                            <NavLink
                                key={to}
                                to={to}
                                end={end}
                                onClick={() => setMobileOpen(false)}
                                className={({ isActive }) =>
                                    `nav-item${isActive ? " active" : ""}`
                                }
                            >
                                <Icon size={18} />
                                <span>{label}</span>
                            </NavLink>
                        ))}
                    </nav>

                    <div className="sidebar-footer">
                        <div className="sidebar-pill">
                            <span className="pulse-dot" />
                            Gemini Pipeline Ready
                        </div>
                    </div>
                </aside>

                <main className="main-content">
                    <div className="page-container">
                        <Outlet />
                    </div>
                </main>
            </div>
        </>
    );
}
