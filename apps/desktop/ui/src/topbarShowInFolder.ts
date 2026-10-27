export type RevealStatus = 'idle' | 'revealed' | 'failed';

export function revealStatusLabel(status: RevealStatus): string {
  switch (status) {
    case 'revealed':
      return '✓ Opened';
    case 'failed':
      return '✗ Failed';
    case 'idle':
    default:
      return '📁 Show';
  }
}

export function revealStatusAriaLabel(status: RevealStatus): string {
  switch (status) {
    case 'revealed':
      return 'Folder opened';
    case 'failed':
      return 'Could not open folder';
    case 'idle':
    default:
      return 'Show project in folder';
  }
}
