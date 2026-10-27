export function handleExportDialogKey(
  e: KeyboardEvent,
  canClose: boolean,
  onClose: () => void,
): void {
  if (e.key === 'Escape' && canClose) {
    e.preventDefault();
    onClose();
  }
}
