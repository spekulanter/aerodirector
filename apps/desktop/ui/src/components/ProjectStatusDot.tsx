import { useProject } from '../project/store';

export function ProjectStatusDot() {
  const { state, save } = useProject();

  if (!state) return null;

  const dirty = state.dirty;
  const label = dirty ? 'Unsaved changes — click to save' : 'All changes saved';
  const color = dirty ? '#e8a030' : '#4caf50';

  const handleClick = () => {
    if (dirty) {
      save();
    }
  };

  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      onClick={handleClick}
      style={{
        display: 'inline-block',
        width: 8,
        height: 8,
        borderRadius: '50%',
        backgroundColor: color,
        marginRight: 6,
        flexShrink: 0,
        cursor: dirty ? 'pointer' : 'default',
      }}
    />
  );
}
