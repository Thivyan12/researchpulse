import React, { useEffect, useState, useCallback, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
    Search,
    RefreshCw,
    Play,
    Square,
    Loader2,
    ArrowRight,
    Newspaper,
    CheckCircle2,
    Clock,
    AlertTriangle,
    Sparkles,
    Timer,
    RotateCcw,
    X
} from "lucide-react";
import { api } from "../api/client";
import StatusBadge from "../components/StatusBadge";
import ErrorDropdown from "../components/ErrorDropdown";

function formatDate(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}

function formatDuration(ms) {
    if (ms === null || ms === undefined) return "Calculating…";
    if (ms <= 0) return "0s";
    const totalSeconds = Math.max(1, Math.round(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
}

function formatStage(stage) {
    const labels = {
        CLAIMING: "Preparing newsletter…",
        CLAIMED: "Prepared newsletter context",
        ANALYZING_WITH_GEMINI: "Analyzing newsletter…",
        VALIDATING_STRUCTURE: "Validating extracted trends…",
        ANALYZING_LABELS: "Refining technology labels…",
        VALIDATING_BUSINESS: "Verifying label taxonomy…",
        VALIDATION_RETRY_PENDING: "Preparing retry…",
        SAVING_TO_DATABASE: "Saving analysis results…"
    };

    if (!stage) return "Processing…";
    if (stage.startsWith("RETRYING_GEMINI")) {
        return stage.replace("RETRYING_GEMINI", "Retrying analysis");
    }
    return labels[stage] || stage;
}

export default function NewslettersPage() {
    const [searchParams, setSearchParams] = useSearchParams();

    const initialProcessed = searchParams.get("processed") || "all";
    const initialResourceId = searchParams.get("resourceId") || "all";

    const [processedFilter, setProcessedFilter] = useState(initialProcessed);
    const [resourceFilter, setResourceFilter] = useState(initialResourceId);
    const [searchInput, setSearchInput] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");

    const [resources, setResources] = useState([]);
    const [newsletters, setNewsletters] = useState([]);
    const [counts, setCounts] = useState({ all: 0, processed: 0, unprocessed: 0 });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const [batchLimit, setBatchLimit] = useState("all");
    const [queueStatus, setQueueStatus] = useState(null);
    const [dismissedRunId, setDismissedRunId] = useState(null);
    const [actionMessage, setActionMessage] = useState(null);
    const [startingAction, setStartingAction] = useState(false);
    const [stoppingAction, setStoppingAction] = useState(false);

    const lastFinishedCountRef = useRef(0);
    const lastRunStateRef = useRef("idle");
    const hasObservedActiveRunRef = useRef(false);

    // Debounce search input
    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(searchInput), 280);
        return () => clearTimeout(timer);
    }, [searchInput]);

    // Load available sources for filter dropdown
    useEffect(() => {
        api.getResources()
            .then((res) => setResources(res.resources || []))
            .catch(() => {});
    }, []);

    const loadNewsletters = useCallback(
        async ({ silent = false } = {}) => {
            if (!silent) {
                setLoading(true);
            }
            setError(null);
            try {
                const res = await api.getNewsletters({
                    processed: processedFilter,
                    resourceId: resourceFilter,
                    search: debouncedSearch
                });
                setNewsletters(res.newsletters || []);
                setCounts(res.counts || { all: 0, processed: 0, unprocessed: 0 });
            } catch (err) {
                setError(err.message);
            } finally {
                if (!silent) {
                    setLoading(false);
                }
            }
        },
        [processedFilter, resourceFilter, debouncedSearch]
    );

    useEffect(() => {
        loadNewsletters();
    }, [loadNewsletters]);

    // Poll pipeline queue status so progress %, ETA, and card states stay live
    const pollQueueStatus = useCallback(async () => {
        try {
            const status = await api.getPipelineStatus();

            if (status.isActive) {
                hasObservedActiveRunRef.current = true;
            } else if (!hasObservedActiveRunRef.current) {
                // On a fresh page load / refresh / reopen, do not resurrect stale
                // error details or finished panels from a previously completed run.
                setQueueStatus(null);
                return;
            }

            setQueueStatus(status);

            const prevFinished = lastFinishedCountRef.current;
            const prevState = lastRunStateRef.current;
            const currFinished = status.finishedCount || 0;
            const currState = status.state || "idle";

            // Silently refresh newsletter cards whenever any item completes/fails or run ends
            if (
                currFinished !== prevFinished ||
                (prevState !== currState &&
                    (currState === "completed" || currState === "stopped"))
            ) {
                loadNewsletters({ silent: true });
            }

            lastFinishedCountRef.current = currFinished;
            lastRunStateRef.current = currState;
        } catch {
            // Ignore transient polling errors
        }
    }, [loadNewsletters]);

    useEffect(() => {
        pollQueueStatus();
    }, [pollQueueStatus]);

    useEffect(() => {
        if (!queueStatus?.isActive) {
            return undefined;
        }
        const interval = setInterval(pollQueueStatus, 1000);
        return () => clearInterval(interval);
    }, [queueStatus?.isActive, pollQueueStatus]);

    const handleProcessedChange = (nextVal) => {
        setProcessedFilter(nextVal);
        const nextParams = new URLSearchParams(searchParams);
        if (nextVal === "all") {
            nextParams.delete("processed");
        } else {
            nextParams.set("processed", nextVal);
        }
        setSearchParams(nextParams, { replace: true });
    };

    const handleResourceChange = (nextVal) => {
        setResourceFilter(nextVal);
        const nextParams = new URLSearchParams(searchParams);
        if (nextVal === "all") {
            nextParams.delete("resourceId");
        } else {
            nextParams.set("resourceId", nextVal);
        }
        setSearchParams(nextParams, { replace: true });
    };

    const handleStartBatch = async () => {
        setStartingAction(true);
        setActionMessage(null);
        setDismissedRunId(null);

        try {
            const payload = {
                includeFailed: true
            };

            if (batchLimit !== "all") {
                payload.limit = Number(batchLimit);
            }

            if (resourceFilter !== "all") {
                payload.resourceId = Number(resourceFilter);
            }

            const res = await api.startPipelineQueue(payload);
            if (res.snapshot) {
                hasObservedActiveRunRef.current = true;
                setQueueStatus(res.snapshot);
                lastFinishedCountRef.current = res.snapshot.finishedCount || 0;
                lastRunStateRef.current = res.snapshot.state || "idle";
            }
            if (res.enqueuedCount === 0) {
                setActionMessage({ type: "success", text: res.message });
            }
        } catch (err) {
            setActionMessage({ type: "error", text: err.message });
        } finally {
            setStartingAction(false);
        }
    };

    const handleEnqueueSingle = async (messageId) => {
        setActionMessage(null);
        setDismissedRunId(null);

        try {
            const res = await api.startPipelineQueue({
                messageIds: [messageId],
                includeFailed: true
            });
            if (res.snapshot) {
                hasObservedActiveRunRef.current = true;
                setQueueStatus(res.snapshot);
                lastFinishedCountRef.current = res.snapshot.finishedCount || 0;
                lastRunStateRef.current = res.snapshot.state || "idle";
            }
            if (res.alreadyRunning && res.enqueuedCount > 0) {
                setActionMessage({
                    type: "success",
                    text: `Newsletter ${messageId} added to processing queue.`
                });
            }
        } catch (err) {
            setActionMessage({ type: "error", text: err.message });
        }
    };

    const handleStopQueue = async () => {
        setStoppingAction(true);
        setActionMessage(null);
        try {
            const res = await api.stopPipelineQueue();
            if (res.snapshot) {
                setQueueStatus(res.snapshot);
            }
        } catch (err) {
            setActionMessage({ type: "error", text: err.message });
        } finally {
            setStoppingAction(false);
        }
    };

    const handleResetStuck = async () => {
        setActionMessage(null);
        try {
            const res = await api.resetStuckNewsletters();
            setActionMessage({
                type: "success",
                text: `Reset ${res.resetCount} stuck newsletter(s) back to pending.`
            });
            await loadNewsletters({ silent: true });
        } catch (err) {
            setActionMessage({ type: "error", text: err.message });
        }
    };

    const isQueueRunning = queueStatus?.state === "running";
    const isQueueStopping = queueStatus?.state === "stopping";
    const isQueueActive = isQueueRunning || isQueueStopping;
    const showQueuePanel =
        queueStatus &&
        queueStatus.state !== "idle" &&
        queueStatus.runId !== dismissedRunId;

    const statusByMessageId = queueStatus?.statusByMessageId || {};
    const stuckProcessingCount = !isQueueActive
        ? newsletters.filter((nl) => !nl.isProcessed && nl.status === "processing").length
        : 0;

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Newsletters</h1>
                    <p className="page-subtitle">
                        Explore your collected newsletters, discover emerging technology developments, and analyze individual issues or multiple newsletters.
                    </p>
                </div>
                <div className="header-actions">
                    <button
                        className="btn btn-secondary"
                        onClick={() => {
                            loadNewsletters();
                            pollQueueStatus();
                        }}
                        disabled={loading}
                    >
                        <RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh
                    </button>
                </div>
            </div>

            {/* Filter Toolbar */}
            <div className="filter-toolbar">
                <div className="filter-group" role="group" aria-label="Filter by processing status">
                    <button
                        type="button"
                        className={`filter-pill ${processedFilter === "all" ? "active" : ""}`}
                        onClick={() => handleProcessedChange("all")}
                    >
                        All
                        <span className="count-chip">{counts.all}</span>
                    </button>

                    <button
                        type="button"
                        className={`filter-pill ${processedFilter === "true" ? "active" : ""}`}
                        onClick={() => handleProcessedChange("true")}
                    >
                        <CheckCircle2 size={14} />
                        Processed
                        <span className="count-chip">{counts.processed}</span>
                    </button>

                    <button
                        type="button"
                        className={`filter-pill ${processedFilter === "false" ? "active" : ""}`}
                        onClick={() => handleProcessedChange("false")}
                    >
                        <Clock size={14} />
                        Not Processed
                        <span className="count-chip">{counts.unprocessed}</span>
                    </button>
                </div>

                <div className="filter-group">
                    <select
                        className="select-control"
                        value={resourceFilter}
                        onChange={(e) => handleResourceChange(e.target.value)}
                        aria-label="Filter by source"
                    >
                        <option value="all">All Sources</option>
                        {resources.map((src) => (
                            <option key={src.id} value={String(src.id)}>
                                {src.name}
                            </option>
                        ))}
                    </select>

                    <div className="search-wrap">
                        <Search size={15} />
                        <input
                            type="text"
                            className="input-control"
                            placeholder="Search content, label, or ID…"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                        />
                    </div>
                </div>
            </div>

            {/* Live Processing Queue & Progress Panel */}
            {showQueuePanel && (
                <section className={`queue-panel ${queueStatus.state}`}>
                    <div className="queue-panel-header">
                        <div>
                            <h3
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 9,
                                    fontSize: "1.02rem",
                                    fontWeight: 700
                                }}
                            >
                                {isQueueRunning && (
                                    <Loader2 size={18} className="spin" color="#2563eb" />
                                )}
                                {isQueueStopping && (
                                    <Loader2 size={18} className="spin" color="#d97706" />
                                )}
                                {queueStatus.state === "completed" && (
                                    <CheckCircle2 size={18} color="#059669" />
                                )}
                                {queueStatus.state === "stopped" && (
                                    <Square size={16} color="#475569" />
                                )}

                                {isQueueRunning && "Processing Newsletters Queue"}
                                {isQueueStopping &&
                                    "Stopping… Waiting for Current Newsletter to Finish"}
                                {queueStatus.state === "completed" &&
                                    "Queue Processing Completed"}
                                {queueStatus.state === "stopped" &&
                                    "Queue Stopped Gracefully"}
                            </h3>
                            <p
                                style={{
                                    fontSize: "0.84rem",
                                    color: "#475569",
                                    marginTop: 4
                                }}
                            >
                                {isQueueStopping
                                    ? "The active newsletter will finish saving cleanly, and all remaining unstarted newsletters will stay unprocessed."
                                    : queueStatus.state === "stopped"
                                    ? `Processed ${queueStatus.completedCount} newsletter(s) (${queueStatus.failedCount} failed). ${queueStatus.cancelledCount} unstarted newsletter(s) returned to pending.`
                                    : queueStatus.state === "completed"
                                    ? `Finished ${queueStatus.totalEnqueued} newsletter(s): ${queueStatus.completedCount} completed, ${queueStatus.failedCount} failed.`
                                    : "Analyzing newsletters sequentially so completed results appear in real time."}
                            </p>
                        </div>

                        <div className="header-actions">
                            <span
                                className="mono"
                                style={{
                                    fontSize: "1.25rem",
                                    fontWeight: 800,
                                    color: "#0f172a"
                                }}
                            >
                                {queueStatus.percentComplete}%
                            </span>

                            {isQueueRunning && (
                                <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={handleStopQueue}
                                    disabled={stoppingAction}
                                >
                                    <Square size={13} />
                                    Stop
                                </button>
                            )}

                            {isQueueStopping && (
                                <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    disabled
                                >
                                    <Loader2 size={13} className="spin" />
                                    Stopping…
                                </button>
                            )}

                            {!isQueueActive && (
                                <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => setDismissedRunId(queueStatus.runId)}
                                    aria-label="Dismiss progress panel"
                                >
                                    <X size={16} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Dynamic Completion Percentage Bar */}
                    <div className="progress-track">
                        <div
                            className="progress-fill"
                            style={{ width: `${queueStatus.percentComplete}%` }}
                        />
                    </div>

                    {/* Live Counters & Dynamic Rolling-Average ETA */}
                    <div className="queue-metrics-row">
                        <span>
                            Progress:{" "}
                            <strong className="mono">
                                {queueStatus.finishedCount} / {queueStatus.totalEnqueued}
                            </strong>
                        </span>
                        <span>
                            Completed:{" "}
                            <strong className="mono" style={{ color: "#059669" }}>
                                {queueStatus.completedCount}
                            </strong>
                        </span>
                        <span>
                            Failed:{" "}
                            <strong
                                className="mono"
                                style={{
                                    color: queueStatus.failedCount > 0 ? "#e11d48" : "#0f172a"
                                }}
                            >
                                {queueStatus.failedCount}
                            </strong>
                        </span>
                        {isQueueActive && (
                            <span>
                                Waiting in Queue:{" "}
                                <strong className="mono">{queueStatus.queuedCount}</strong>
                            </span>
                        )}
                        {isQueueActive && (
                            <span
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 5
                                }}
                            >
                                <Timer size={14} color="#2563eb" />
                                ETA:{" "}
                                <strong className="mono">
                                    {queueStatus.avgDurationMs === null
                                        ? "Calculating after 1st newsletter…"
                                        : `~${formatDuration(queueStatus.estimatedRemainingMs)}`}
                                </strong>
                                {queueStatus.avgDurationMs !== null && (
                                    <span style={{ color: "#64748b" }}>
                                        (avg {formatDuration(queueStatus.avgDurationMs)}/item)
                                    </span>
                                )}
                            </span>
                        )}
                    </div>

                    {/* Active Newsletter Status Strip */}
                    {queueStatus.currentItem && (
                        <div className="queue-active-strip">
                            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                <span className="status-badge processing">
                                    <Loader2 size={13} className="spin" />
                                    Active
                                </span>
                                <strong>{queueStatus.currentItem.resourceName}</strong>
                                <span className="mono" style={{ color: "#64748b" }}>
                                    {queueStatus.currentItem.messageId}
                                </span>
                                <span style={{ color: "#2563eb", fontWeight: 600 }}>
                                    {formatStage(queueStatus.currentItem.stage)}
                                </span>
                            </div>
                            <span className="mono" style={{ color: "#64748b" }}>
                                Elapsed: {formatDuration(queueStatus.currentItem.elapsedMs)}
                            </span>
                        </div>
                    )}

                    {/* Collapsible Failed Items Dropdown in Queue Panel (hidden until clicked) */}
                    {queueStatus.failedCount > 0 && (
                        <ErrorDropdown
                            label={`View Failed Newsletters (${queueStatus.failedCount})`}
                            errors={(queueStatus.results || [])
                                .filter((r) => r.status === "failed")
                                .map((r) => ({
                                    layer: r.errors?.[0]?.layer || "FAILED",
                                    code: r.messageId,
                                    path: r.resourceName,
                                    message: r.error || "Processing failed."
                                }))}
                        />
                    )}
                </section>
            )}

            {/* Conditional Action Bar when "Not Processed" filter is selected */}
            {processedFilter === "false" && (
                <div className="process-banner">
                    <div className="process-banner-text">
                        <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <Sparkles size={17} color="#d97706" />
                            Unprocessed Newsletters Queue ({newsletters.length})
                        </h3>
                        <p>
                            Process unprocessed newsletters one-by-one with live progress, dynamic ETA, isolated error handling, and graceful stop.
                        </p>
                    </div>

                    <div className="header-actions">
                        {stuckProcessingCount > 0 && (
                            <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={handleResetStuck}
                                title="Reset rows left in processing from an earlier interrupted run"
                            >
                                <RotateCcw size={14} />
                                Reset {stuckProcessingCount} Stuck
                            </button>
                        )}

                        <select
                            className="select-control"
                            value={batchLimit}
                            onChange={(e) => setBatchLimit(e.target.value)}
                            disabled={startingAction || isQueueStopping}
                            aria-label="Batch size"
                            style={{ background: "#ffffff" }}
                        >
                            <option value="all">Process All</option>
                            <option value="1">Process 1</option>
                            <option value="5">Process 5</option>
                            <option value="10">Process 10</option>
                        </select>

                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={handleStartBatch}
                            disabled={
                                startingAction ||
                                isQueueStopping ||
                                newsletters.length === 0
                            }
                        >
                            {startingAction ? (
                                <>
                                    <Loader2 size={16} className="spin" />
                                    Starting…
                                </>
                            ) : isQueueRunning ? (
                                <>
                                    <Play size={15} />
                                    Enqueue Remaining
                                </>
                            ) : (
                                <>
                                    <Play size={15} />
                                    Process Unprocessed Newsletters
                                </>
                            )}
                        </button>
                    </div>
                </div>
            )}

            {/* Action Feedback Banner */}
            {actionMessage && (
                <div className={`result-banner ${actionMessage.type}`}>
                    <span>{actionMessage.text}</span>
                    <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setActionMessage(null)}
                        aria-label="Dismiss message"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* Main Content */}
            {loading ? (
                <div className="loading-panel">
                    <Loader2 size={28} className="spin" color="#2563eb" />
                    <span>Loading newsletters…</span>
                </div>
            ) : error ? (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load newsletters</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                    <button className="btn btn-primary" onClick={() => loadNewsletters()}>
                        Retry
                    </button>
                </div>
            ) : newsletters.length === 0 ? (
                <div className="empty-state">
                    <Newspaper size={32} color="#64748b" />
                    <h3>No newsletters match this filter</h3>
                    <p style={{ fontSize: "0.88rem" }}>
                        {processedFilter === "false"
                            ? "All newsletters for this selection have been processed!"
                            : "Try adjusting your search or filter options."}
                    </p>
                </div>
            ) : (
                <div className="newsletter-grid">
                    {newsletters.map((nl) => {
                        const liveState = statusByMessageId[nl.messageId];
                        const effectiveProcessed =
                            nl.isProcessed || liveState?.state === "completed";
                        const effectiveStatus = effectiveProcessed
                            ? "completed"
                            : liveState?.state || nl.status;
                        const queuePosition =
                            liveState?.state === "queued" ? liveState.position : null;

                        const isCardProcessing = effectiveStatus === "processing";
                        const isCardQueued = effectiveStatus === "queued";
                        const hasInMemoryError =
                            !effectiveProcessed &&
                            liveState?.state === "failed" &&
                            ((liveState.errors && liveState.errors.length > 0) ||
                                Boolean(liveState.error));

                        const visibleLabels = nl.labels.slice(0, 4);
                        const remainingLabels = nl.labels.length - visibleLabels.length;

                        return (
                            <article key={nl.messageId} className="newsletter-card">
                                <div className="newsletter-card-body">
                                    <div className="newsletter-meta">
                                        <span className="source-chip">{nl.resourceName}</span>
                                        <span className="date-text">{formatDate(nl.createdAt)}</span>
                                    </div>

                                    <div
                                        className="mono"
                                        style={{ fontSize: "0.73rem", color: "#94a3b8" }}
                                    >
                                        ID: {nl.messageId}
                                    </div>

                                    <p className="newsletter-excerpt">
                                        {nl.excerpt || "No plain-text preview available."}
                                    </p>

                                    <Link
                                        to={`/newsletters/${encodeURIComponent(nl.messageId)}`}
                                        className="see-more-link"
                                    >
                                        See more… <ArrowRight size={14} />
                                    </Link>

                                    {/* Extracted technology direction tags */}
                                    {nl.labels.length > 0 && (
                                        <div className="label-tags-row">
                                            {visibleLabels.map((lbl) => (
                                                <span
                                                    key={lbl.labelId}
                                                    className="label-tag"
                                                    title={lbl.labelDescription}
                                                >
                                                    <span>{lbl.labelName}</span>
                                                    <span className="occ">×{lbl.occurrenceCount}</span>
                                                </span>
                                            ))}
                                            {remainingLabels > 0 && (
                                                <span className="label-tag">+{remainingLabels} more</span>
                                            )}
                                        </div>
                                    )}

                                    {/* Collapsible Error Dropdown (in-memory failure only; hidden until clicked) */}
                                    {hasInMemoryError && (
                                        <ErrorDropdown
                                            errors={liveState.errors}
                                            fallbackText={liveState.error || null}
                                            label="View Failure Error"
                                            compact
                                        />
                                    )}
                                </div>

                                {/* Bottom Processing Status Footer */}
                                <div className="newsletter-card-footer">
                                    <StatusBadge
                                        isProcessed={effectiveProcessed}
                                        status={effectiveStatus}
                                        queuePosition={queuePosition}
                                    />

                                    {effectiveProcessed ? (
                                        <span
                                            className="mono"
                                            style={{ fontSize: "0.76rem", color: "#64748b" }}
                                        >
                                            {nl.labels.length} label{nl.labels.length === 1 ? "" : "s"} ·{" "}
                                            {nl.totalOccurrences} hit{nl.totalOccurrences === 1 ? "" : "s"}
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            disabled={
                                                isCardProcessing ||
                                                isCardQueued ||
                                                isQueueStopping
                                            }
                                            onClick={() => handleEnqueueSingle(nl.messageId)}
                                        >
                                            {isCardProcessing ? (
                                                <>
                                                    <Loader2 size={13} className="spin" />
                                                    Processing…
                                                </>
                                            ) : isCardQueued ? (
                                                <>Queued #{queuePosition}</>
                                            ) : isQueueRunning ? (
                                                <>
                                                    <Play size={12} />
                                                    Add to Queue
                                                </>
                                            ) : (
                                                <>
                                                    <Play size={12} />
                                                    Process
                                                </>
                                            )}
                                        </button>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
