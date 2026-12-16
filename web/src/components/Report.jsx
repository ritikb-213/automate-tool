import { Download, Printer } from 'lucide-react';
import { useApi } from '../api.js';
import { Markdown } from './ui.jsx';

/** Turns each table into a list with the column names, one line per row. */
const asLists = (markdown) => markdown.replace(/^\|.*\|\n\|[ |:-]+\|\n(?:\|.*\|\n?)*/gm, (table) => {
  const rows = table.trim().split('\n').map((row) => row.split('|').slice(1, -1).map((c) => c.trim()));
  const [head, , ...body] = rows;
  const lines = body.map((r) => (head[0] === 'Field' ? `- **${r[0]}:** ${r[1]}` : `- **${r[0]}**: ${head.slice(1).map((h, i) => `${h}: ${r[i + 1]}`).join('; ')}`));
  return `${lines.join('\n')}\n\n`;
});

export default function Report({ taskId, projectId, title, onClose }) {
  const { data, error } = useApi(projectId ? `/projects/${projectId}/report` : `/tasks/${taskId}/report`);
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data.markdown], { type: 'text/markdown' }));
    link.download = `report-${title.replace(/[^\w -]+/g, '').slice(0, 50) || taskId}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  return (
    <div className="modal" role="dialog" aria-label={projectId ? 'Project report' : 'Task report'}>
      <div className="modal__box modal__box--report">
        <div className="card__head modal__tools">
          <h2 className="card__title">{projectId ? 'Project report' : 'Task report'}</h2>
          <span className="row">
            <button type="button" className="button button--secondary" disabled={!data} onClick={download}><Download size={15} /> Download</button>
            <button type="button" className="button button--secondary" onClick={() => window.print()}><Printer size={15} /> Print</button>
            <button type="button" className="button button--secondary" onClick={onClose}>Close</button>
          </span>
        </div>
        {error && <div className="notice notice--danger">{error}</div>}
        {data && <Markdown>{asLists(data.markdown)}</Markdown>}
      </div>
    </div>
  );
}
