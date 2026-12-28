import React, { useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp } from "lucide-react";

function normalizeErrors(errors, fallbackText) {
    if (Array.isArray(errors) && errors.length > 0) {
        return errors.map((err) => {
            if (typeof err === "string") {
                return {
                    layer: "PIPELINE",
                    code: "PROCESSING_ERROR",
                    path: "$",
                    message: err
                };
            }
            return {
                layer: err.layer || "PIPELINE",
                code: err.code || "PROCESSING_ERROR",
                path: err.path || "$",
                message: err.message || String(err)
            };
        });
    }

    if (typeof errors === "string" && errors.trim()) {
        return [
            {
                layer: "PIPELINE",
                code: "PROCESSING_ERROR",
                path: "$",
                message: errors.trim()
            }
        ];
    }

    if (fallbackText) {
        return [
            {
                layer: "PIPELINE",
                code: "PROCESSING_ERROR",
                path: "$",
                message: fallbackText
            }
        ];
    }

    return [
        {
            layer: "PIPELINE",
            code: "NO_DETAILS_RECORDED",
            path: "$",
            message:
                "No error details were recorded for this earlier failure. Click Process to retry and capture detailed diagnostics."
        }
    ];
}

/**
 * Collapsible error dropdown: hidden by default and expanded ONLY when clicked.
 */
export default function ErrorDropdown({
    errors,
    fallbackText = null,
    label = "Error Details",
    compact = false
}) {
    const [open, setOpen] = useState(false);
    const items = normalizeErrors(errors, fallbackText);

    return (
        <div className={`error-dropdown ${compact ? "compact" : ""}`}>
            <button
                type="button"
                className="error-dropdown-trigger"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
            >
                <span className="error-dropdown-trigger-left">
                    <AlertCircle size={14} />
                    <span>
                        {label}
                        {items.length > 1 ? ` (${items.length})` : ""}
                    </span>
                </span>
                {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {open && (
                <div className="error-dropdown-body">
                    {items.map((item, idx) => (
                        <div key={`${item.code}-${idx}`} className="error-dropdown-item">
                            <div className="error-dropdown-meta">
                                <span className="error-layer-tag">{item.layer}</span>
                                <span className="mono error-code-text">{item.code}</span>
                                {item.path && item.path !== "$" && (
                                    <span className="mono error-path-text">{item.path}</span>
                                )}
                            </div>
                            <p className="error-dropdown-msg">{item.message}</p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
