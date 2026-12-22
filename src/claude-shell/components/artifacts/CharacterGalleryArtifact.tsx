import React, { useState } from 'react';
import { Loader2, Sparkles, UserPlus } from 'lucide-react';
import type { CharacterGalleryArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const CharacterGalleryArtifactView: React.FC<{
  artifact: CharacterGalleryArtifact;
  createController?: CreateWorkspaceController;
}> = ({ artifact, createController }) => {
  const characters =
    createController?.assetsData?.characters && createController.assetsData.characters.length > 0
      ? createController.assetsData.characters
      : artifact.data.characters;

  const [name, setName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [appearance, setAppearance] = useState('');

  const busy = createController?.busyAction === 'char-upsert';

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<UserPlus size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${characters.length} profiles`}
      onRefresh={createController ? () => createController.refresh() : undefined}
      refreshing={Boolean(createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {characters.length > 0
            ? characters.map((c: any) => c.name).join(', ')
            : 'No characters configured yet — add a consistency profile'}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {characters.length === 0 ? (
            <div className="p-3 rounded-md border border-dashed border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)]">
              No character profiles defined yet. Create one below to enforce character continuity across scenes.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {characters.map((ch: any) => (
                <div
                  key={ch.id}
                  className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--cc-text)] truncate">{ch.name}</div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                      {ch.role || 'character'} · {ch.status || 'draft'}
                    </div>
                  </div>
                  <Sparkles size={13} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
                </div>
              ))}
            </div>
          )}

          {createController && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim()) return;
                void createController.upsertCharacter({
                  name: name.trim(),
                  roleDescription: roleDesc.trim() || undefined,
                  appearanceNotes: appearance.trim() || undefined,
                });
                setName('');
                setRoleDesc('');
                setAppearance('');
              }}
              className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 space-y-2"
            >
              <div className="text-[11px] font-medium text-[var(--cc-text)]">Add Character Consistency Profile</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Character name (e.g. Maya)"
                  className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11.5px] text-[var(--cc-text)]"
                />
                <input
                  type="text"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  placeholder="Role (e.g. Narrator, Lead Founder)"
                  className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11.5px] text-[var(--cc-text)]"
                />
              </div>
              <input
                type="text"
                value={appearance}
                onChange={(e) => setAppearance(e.target.value)}
                placeholder="Appearance & wardrobe continuity notes..."
                className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11.5px] text-[var(--cc-text)]"
              />
              <button
                type="submit"
                disabled={!name.trim() || busy}
                className="cc-btn-accent inline-flex items-center gap-1.5 px-3 py-1 rounded-control text-[11px] disabled:opacity-45 cursor-pointer"
              >
                {busy && <Loader2 size={11} className="animate-spin" />}
                <span>Save Character Profile</span>
              </button>
            </form>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
