import { Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import Discover from "./pages/Discover";
import NotFound from "./pages/NotFound";
import TokenPage from "./pages/TokenPage";
import CreateLaunch from "./pages/CreateLaunch";
import Verification from "./pages/Verification";
import ComplianceDashboard from "./pages/ComplianceDashboard";

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Discover />} />
        <Route path="/token/:address" element={<TokenPage />} />
        <Route path="/create" element={<CreateLaunch />} />
        <Route path="/verify" element={<Verification />} />
        <Route path="/admin" element={<ComplianceDashboard />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}
