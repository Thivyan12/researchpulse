import React, { useEffect, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import {
    ArrowLeft,
    Loader2,
    AlertTriangle,
    Play,
    Tags,
    Calendar,
    Mail,
    Hash
} from "lucide-react";
import { api } from "../api/client";
import StatusBadge from "../components/StatusBadge";
import ErrorDropdown from "../components/ErrorDropdown";
import NewsletterContentRenderer from "../components/NewsletterContentRenderer";

function formatDateTime(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

export default function NewsletterDetailPage() {
    const { messageId } = useParams();
    const [newsletter, setNewsletter] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [processing, setProcessing] = useState(false);
    const [feedback, setFeedback] = useState(null);
    const [inMemoryErrors, setInMemoryErrors] = useState(null);

    const loadDetail = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.getNewsletterDetail(messageId);
            setNewsletter(res.newsletter);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, [messageId]);

    useEffect(() => {
        loadDetail();
        api.getPipelineStatus()
            .then((status) => {
                if (!status.isActive) return;
                const itemState = status.statusByMessageId?.[messageId];
                if (itemState?.state === "failed") {
                    setInMemoryErrors(
                        itemState.errors?.length > 0
                            ? itemState.errors
                            : itemState.error || null
                    );
                }
            })
            .catch(() => {});
    }, [loadDetail, messageId]);

    const handleProcessThis = async () => {
        setProcessing(true);
        setFeedback(null);
        setInMemoryErrors(null);
        try {
            const res = await api.startPipelineQueue({
                messageIds: [messageId],
                includeFailed: true
            });

            setFeedback({
                type: "success",
                message:
                    res.alreadyRunning && res.enqueuedCount > 0
                        ? "Added this newsletter to the active processing queue. Status will update automatically once complete."
                        : "Processing started for this newsletter. Waiting for completion…"
            });

            // Poll until this newsletter finishes processing or queue goes idle
            const pollUntilDone = async () => {
                for (let i = 0; i < 180; i++) {
                    await new Promise((r) => setTimeout(r, 1200));
                    const status = await api.getPipelineStatus();
                    const itemState = status.statusByMessageId?.[messageId];

                    if (itemState?.state === "completed") {
                        setFeedback({
                            type: "success",
                            message: "Newsletter analyzed and persisted successfully."
                        });
                        await loadDetail();
                        return;
                    }

                    if (itemState?.state === "failed") {
                        setInMemoryErrors(
                            itemState.errors?.length > 0
                                ? itemState.errors
                                : itemState.error || "Validation or API error."
                        );
                        setFeedback({
                            type: "error",
                            message: "Processing failed. Click the error dropdown below to inspect details."
                        });
                        await loadDetail();
                        return;
                    }

                    if (!status.isActive) {
                        await loadDetail();
                        return;
                    }
                }
            };

            await pollUntilDone();
        } catch (err) {
            setFeedback({
                type: "error",
                message: `Processing error: ${err.message}`
            });
        } finally {
            setProcessing(false);
        }
    };

    if (loading) {
        return (
            <div className="loading-panel">
                <Loader2 size={28} className="spin" color="#2563eb" />
                <span>Loading full newsletter content…</span>
            </div>
        );
    }

    if (error || !newsletter) {
        return (
            <div>
                <Link to="/newsletters" className="btn btn-ghost" style={{ marginBottom: 16 }}>
                    <ArrowLeft size={16} /> Back to Newsletters
                </Link>
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Newsletter not found</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error || "Record does not exist."}</p>
                </div>
            </div>
        );
    }

    return (
        <div>
            <div style={{ marginBottom: 18 }}>
                <Link to="/newsletters" className="btn btn-ghost">
                    <ArrowLeft size={16} /> Back to Newsletters
                </Link>
            </div>

            <div className="page-header">
                <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                        <span className="source-chip">{newsletter.resourceName}</span>
                        <StatusBadge
                            isProcessed={newsletter.isProcessed}
                            status={processing ? "processing" : newsletter.status}
                        />
                    </div>
                    <h1 className="page-title">Full Newsletter Content</h1>
                    <div
                        style={{
                            display: "flex",
                            gap: 18,
                            flexWrap: "wrap",
                            marginTop: 8,
                            fontSize: "0.84rem",
                            color: "#64748b"
                        }}
                    >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <Hash size={14} />
                            <span className="mono">{newsletter.messageId}</span>
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <Mail size={14} />
                            {newsletter.sourceEmail}
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <Calendar size={14} />
                            {formatDateTime(newsletter.createdAt)}
                        </span>
                    </div>
                </div>

                {!newsletter.isProcessed && (
                    <div className="header-actions">
                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={handleProcessThis}
                            disabled={processing}
                        >
                            {processing ? (
                                <>
                                    <Loader2 size={16} className="spin" />
                                    Processing…
                                </>
                            ) : (
                                <>
                                    <Play size={15} />
                                    Process This Newsletter
                                </>
                            )}
                        </button>
                    </div>
                )}
            </div>

            {feedback && (
                <div className={`result-banner ${feedback.type}`}>{feedback.message}</div>
            )}

            {!newsletter.isProcessed && inMemoryErrors && (
                <div style={{ marginBottom: 20 }}>
                    <ErrorDropdown
                        errors={inMemoryErrors}
                        label="View Failure Error Details"
                    />
                </div>
            )}

            <div className="detail-grid">
                {/* Full Newsletter Body */}
                <div className="card card-padded">
                    <div className="card-header">
                        <div>
                            <h2 className="card-title">Newsletter Content</h2>
                            <p className="card-subtitle">
                                Formatted edition view with clickable references and media
                            </p>
                        </div>
                        <span className="mono" style={{ fontSize: "0.78rem", color: "#64748b" }}>
                            {newsletter.content.length.toLocaleString()} chars
                        </span>
                    </div>

                    <div className="newsletter-reader-scroll">
                        <NewsletterContentRenderer content={newsletter.content} />
                    </div>
                </div>

                {/* Extracted Tech Labels Sidebar */}
                <aside className="card card-padded">
                    <div className="card-header">
                        <div>
                            <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <Tags size={17} color="#4f46e5" />
                                Identified Tech Directions
                            </h2>
                            <p className="card-subtitle">
                                {newsletter.totalOccurrences} total mention
                                {newsletter.totalOccurrences === 1 ? "" : "s"} identified in this issue
                            </p>
                        </div>
                    </div>

                    {newsletter.labels.length === 0 ? (
                        <div className="empty-state" style={{ padding: "32px 16px" }}>
                            <p style={{ fontSize: "0.86rem" }}>
                                {newsletter.isProcessed
                                    ? "No technological development directions were identified in this issue."
                                    : "This newsletter has not been analyzed yet."}
                            </p>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                            {newsletter.labels.map((lbl) => (
                                <div
                                    key={lbl.labelId}
                                    style={{
                                        padding: "14px 16px",
                                        borderRadius: 12,
                                        border: "1px solid #e2e8f0",
                                        background: "#f8fafc"
                                    }}
                                >
                                    <div
                                        style={{
                                            display: "flex",
                                            alignItems: "flex-start",
                                            justifyContent: "space-between",
                                            gap: 10,
                                            marginBottom: 6
                                        }}
                                    >
                                        <strong style={{ fontSize: "0.92rem", color: "#0f172a" }}>
                                            {lbl.labelName}
                                        </strong>
                                        <span
                                            className="mono"
                                            style={{
                                                fontSize: "0.75rem",
                                                fontWeight: 700,
                                                color: "#2563eb",
                                                background: "#eff6ff",
                                                padding: "2px 8px",
                                                borderRadius: 999,
                                                flexShrink: 0
                                            }}
                                        >
                                            ×{lbl.occurrenceCount}
                                        </span>
                                    </div>
                                    <p style={{ fontSize: "0.82rem", color: "#475569", lineHeight: 1.5 }}>
                                        {lbl.labelDescription}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </aside>
            </div>
        </div>
    );
}
