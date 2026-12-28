import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import Layout from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import SourceAnalyticsPage from "./pages/SourceAnalyticsPage";
import NewslettersPage from "./pages/NewslettersPage";
import NewsletterDetailPage from "./pages/NewsletterDetailPage";
import LabelsPage from "./pages/LabelsPage";

export default function App() {
    return (
        <Routes>
            <Route element={<Layout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/sources" element={<SourceAnalyticsPage />} />
                <Route path="/newsletters" element={<NewslettersPage />} />
                <Route path="/newsletters/:messageId" element={<NewsletterDetailPage />} />
                <Route path="/labels" element={<LabelsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
        </Routes>
    );
}
