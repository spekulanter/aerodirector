import { useProject } from '../project/store';

const dotStyle: React.CSSProperties = {
  display: 'inline-block',
  width: 8,
  height: 8,
  borderRadius: '50%',
  marginRight: 6,
  flexShrink: 0,
};

const buttonReset: React.CSSProperties = {
  ...dotStyle,
  border: 'none',
  padding: 0,
  cursor: 'pointer',
};

export function ProjectStatusDot() {
  const { state, save } = useProject();

  if (!state) return null;

  const dirty = state.dirty;
  const color = dirty ? '#e8a030' : '#4caf50';

  if (dirty) {
    return (
      <button
        type="button"
        onClick={save}
        aria-label="Unsaved changes — press to save"
        title="Unsaved changes — press to save"
        style={{ ...buttonReset, backgroundColor: color }}
      />
    );
  }

  return (
    <span
      role="status"
      aria-label="All changes saved"
      title="All changes saved"
      style={{ ...dotStyle, backgroundColor: color }}
    />
  );
}
