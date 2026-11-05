export default function Placeholder({ title }: { title: string }) {
  return (
    <div className="panel">
      <h2>{title}</h2>
      <p className="hint">该页面待开发（后续逐页补齐）。</p>
    </div>
  );
}
