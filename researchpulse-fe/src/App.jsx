import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import Layout from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import SourceAnalyticsPage from "./pages/SourceAnalyticsPage";
import NewslettersPage from "./pages/NewslettersPage";
import NewsletterDetailPage from "./pages/NewsletterDetailPage";
import LabelsPage from "./pages/LabelsPage";
import SourcesPage from "./pages/SourcesPage";
import FetchNewslettersPage from "./pages/FetchNewslettersPage";

export default function App() {
    return (
        <Routes>
            <Route element={<Layout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/source-analytics" element={<SourceAnalyticsPage />} />
                <Route path="/newsletters" element={<NewslettersPage />} />
                <Route path="/newsletters/:messageId" element={<NewsletterDetailPage />} />
                <Route path="/labels" element={<LabelsPage />} />
                <Route path="/sources" element={<SourcesPage />} />
                <Route path="/fetch" element={<FetchNewslettersPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
        </Routes>
    );
}
