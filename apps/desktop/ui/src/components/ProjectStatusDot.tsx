import { useProject } from '../project/store';

export function ProjectStatusDot() {
  const { state } = useProject();

  if (!state) return null;

  const dirty = state.dirty;
  const label = dirty ? 'Unsaved changes' : 'All changes saved';
  const color = dirty ? '#e8a030' : '#4caf50';

  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      style={{
        display: 'inline-block',
        width: 8,
        height: 8,
        borderRadius: '50%',
        backgroundColor: color,
        marginRight: 6,
        flexShrink: 0,
      }}
    />
  );
}
