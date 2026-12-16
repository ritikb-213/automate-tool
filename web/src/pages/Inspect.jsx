import { useApi } from '../api.js';
import { Card } from '../components/ui.jsx';
import BrowserView from '../components/BrowserView.jsx';
import ChatPanel from '../components/ChatPanel.jsx';

export default function Inspect() {
  const { data: projects } = useApi('/projects');
  return (
    <>
      <h1 className="page-title">Website Inspection</h1>
      <div className="inspect">
        <Card><BrowserView home={projects?.find((p) => p.devUrl)?.devUrl} /></Card>
        <Card title="Ask about this page"><ChatPanel projectId={projects?.length === 1 ? projects[0].id : undefined} screenOption /></Card>
      </div>
    </>
  );
}
