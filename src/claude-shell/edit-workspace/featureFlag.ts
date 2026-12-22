/**
 * Feature flag gating the additive FRAMORA Edit Workspace view.
 * Set VITE_EDIT_WORKSPACE_ENABLED=false in env to switch off cleanly without removing code.
 */
export function isEditWorkspaceEnabled(): boolean {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_EDIT_WORKSPACE_ENABLED as string | undefined)
      : undefined;
  if (raw === undefined || raw === null || raw === '') return true;
  const normalized = String(raw).trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0' && normalized !== 'off';
}
