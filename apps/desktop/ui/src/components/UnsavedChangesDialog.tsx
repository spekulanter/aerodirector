import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

interface UnsavedChangesDialogProps {
  projectName: string | null;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedChangesDialog({
  projectName,
  busy,
  onSave,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  const name = projectName ?? 'Untitled';
  return (
    <Modal aria-label="Unsaved changes" onClose={onCancel}>
      <h2>Unsaved Changes</h2>
      <p>
        Project <strong>{name}</strong> has unsaved changes. What would you like to do?
      </p>
      <div className="Modal-actions">
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={onDiscard} disabled={busy}>
          Discard
        </Button>
        <Button primary onClick={onSave} disabled={busy}>
          Save &amp; Continue
        </Button>
      </div>
    </Modal>
  );
}
