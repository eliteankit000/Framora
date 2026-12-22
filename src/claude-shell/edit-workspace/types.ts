export type EditWorkspaceViewMode = 'chat' | 'workspace';

export type EditLeftNavItem =
  | 'media'
  | 'references'
  | 'scenes'
  | 'storyboard'
  | 'editing-plan'
  | 'styles'
  | 'brand-assets'
  | 'music-sfx'
  | 'captions'
  | 'graphics'
  | 'effects'
  | 'transitions'
  | 'exports';

export type EditDockTab =
  | 'timeline'
  | 'storyboard'
  | 'audio'
  | 'captions'
  | 'graphics'
  | 'effects'
  | 'processing'
  | 'qa'
  | 'history'
  | 'exports';

export type EditRightTab = 'inspector' | 'properties' | 'qa' | 'history';

export type MobileWorkspaceTab = 'workspace' | 'timeline' | 'inspector' | 'composer';

export type EditSaveState = 'saved' | 'saving' | 'unsaved' | 'failed';

export type EditQaStatus =
  | 'Not Run'
  | 'PASS'
  | 'PASS_WITH_WARNINGS'
  | 'NEEDS_REVIEW'
  | 'FAIL'
  | 'BLOCKED';

export interface LeftNavItemSpec {
  id: EditLeftNavItem;
  label: string;
  phaseNote: string;
}

/** Authoritative order and labels from wireframe spec. */
export const EDIT_LEFT_NAV_ITEMS: ReadonlyArray<LeftNavItemSpec> = [
  { id: 'media', label: 'Media', phaseNote: 'W2' },
  { id: 'references', label: 'References', phaseNote: 'W3' },
  { id: 'scenes', label: 'Scenes', phaseNote: 'W2' },
  { id: 'storyboard', label: 'Storyboard', phaseNote: 'W4' },
  { id: 'editing-plan', label: 'Editing Plan', phaseNote: 'W4' },
  { id: 'styles', label: 'Styles', phaseNote: 'W3' },
  { id: 'brand-assets', label: 'Brand Assets', phaseNote: 'W3' },
  { id: 'music-sfx', label: 'Music & SFX', phaseNote: 'W6' },
  { id: 'captions', label: 'Captions', phaseNote: 'W6' },
  { id: 'graphics', label: 'Graphics', phaseNote: 'W6' },
  { id: 'effects', label: 'Effects', phaseNote: 'W6' },
  { id: 'transitions', label: 'Transitions', phaseNote: 'W6' },
  { id: 'exports', label: 'Exports', phaseNote: 'W7' },
];

/** Authoritative dock pill tabs in order from wireframe spec. */
export const EDIT_DOCK_TABS: ReadonlyArray<{ id: EditDockTab; label: string }> = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'storyboard', label: 'Storyboard' },
  { id: 'audio', label: 'Audio' },
  { id: 'captions', label: 'Captions' },
  { id: 'graphics', label: 'Graphics' },
  { id: 'effects', label: 'Effects' },
  { id: 'processing', label: 'Processing' },
  { id: 'qa', label: 'QA' },
  { id: 'history', label: 'History' },
  { id: 'exports', label: 'Exports' },
];

/** Authoritative right panel pill tabs in order from wireframe spec. */
export const EDIT_RIGHT_TABS: ReadonlyArray<{ id: EditRightTab; label: string }> = [
  { id: 'inspector', label: 'Inspector' },
  { id: 'properties', label: 'Properties' },
  { id: 'qa', label: 'QA' },
  { id: 'history', label: 'History' },
];

export const MOBILE_WORKSPACE_TABS: ReadonlyArray<{ id: MobileWorkspaceTab; label: string }> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'inspector', label: 'Inspector' },
  { id: 'composer', label: 'Composer' },
];

export type SelectionElementType =
  | 'scene'
  | 'clip'
  | 'shot'
  | 'audio'
  | 'caption'
  | 'graphic'
  | 'track'
  | 'time_range'
  | 'mixed'
  | 'none';

export interface EditWorkspaceSelection {
  type: SelectionElementType;
  elementIds: string[];
  clipIds: string[];
  sceneIds: string[];
  trackIds: string[];
  timeRanges: Array<{ start: number; end: number }>;
  locked: boolean;
  lockedIds: string[];
  sourceLabel: string | null;
  boundRevisionId: string | null;
}

export interface SessionEventItem {
  id: string;
  ts: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  source: string;
  title: string;
  detail?: string;
}

export interface EditSessionState {
  projectId: string;
  viewMode: EditWorkspaceViewMode;
  timelineRevisionId: string | null;
  previewRevisionId: string | null;
  editingPlanRevisionId: string | null;
  selection: EditWorkspaceSelection;
  playheadSec: number;
  activeLeftItem: EditLeftNavItem;
  activeDockTab: EditDockTab;
  activeRightTab: EditRightTab;
  leftNavCollapsed: boolean;
  rightPanelCollapsed: boolean;
  jobStatus: string;
  qaStatus: EditQaStatus;
  saveState: EditSaveState;
  lastSavedAt: string | null;
  lastError: string | null;
  sessionEvents: SessionEventItem[];
}

/**
 * Verified renderer capabilities mirrored from:
 * - server/lib/edit-mode/director-storyboard.ts (EDIT_RENDERER_CAPABILITIES)
 * - server/lib/edit-mode/intelligence-engine.ts (SUPPORTED_REFRAME_MODES, SUPPORTED_EFFECT_PRESETS)
 * - server/lib/edit-mode/editing-engine.ts (transitions, camera motions, audio mix)
 */
export const REGISTERED_EFFECT_CAPABILITIES: ReadonlyArray<{
  id: string;
  group: string;
  label: string;
  supported: boolean;
  reason: string;
}> = [
  { id: 'color_eq', group: 'Colour', label: 'Brightness / Contrast / Saturation / Vignette', supported: true, reason: 'FFmpeg eq + vignette filter stage' },
  { id: 'cinematic_warm', group: 'Colour', label: 'Cinematic Warm', supported: true, reason: 'colorbalance + vignette preset' },
  { id: 'cool_contrast', group: 'Colour', label: 'Cool Crisp', supported: true, reason: 'colorbalance + eq contrast preset' },
  { id: 'soft_glow', group: 'Glow', label: 'Soft Atmosphere', supported: true, reason: 'unsharp optical softening filter' },
  { id: 'film_grain', group: 'Grain', label: 'Organic Grain', supported: true, reason: 'temporal luminance noise filter' },
  { id: 'speed_pts', group: 'Speed & Freeze', label: 'Speed (0.5× – 2.0×)', supported: true, reason: 'FFmpeg setpts + atempo' },
  { id: 'reframe_modes', group: 'Crop & Reframing', label: 'Letterbox / Smart Crop / Subject Left / Subject Right', supported: true, reason: 'scale + crop aspect adaptation' },
  { id: 'camera_motion', group: 'Camera', label: 'Static / Zoom In / Zoom Out / Pan Left / Pan Right', supported: true, reason: 'zoompan + crop motion filter' },
  { id: 'freeze_frame', group: 'Speed & Freeze', label: 'Freeze Frame', supported: false, reason: 'Not registered in editing-engine.ts' },
  { id: 'blur_bg', group: 'Blur', label: 'Gaussian / Background Blur', supported: false, reason: 'Not registered in editing-engine.ts' },
  { id: 'masks', group: 'Masks', label: 'Rotoscoping / Vector Masks', supported: false, reason: 'Not registered in editing-engine.ts' },
  { id: 'object_tracking', group: 'Overlays', label: 'Object Tracking / Removal', supported: false, reason: 'Not supported by current FFmpeg pipeline' },
];

export const REGISTERED_TRANSITION_CAPABILITIES: ReadonlyArray<{
  id: string;
  label: string;
  supported: boolean;
  note: string;
}> = [
  { id: 'cut', label: 'Hard Cut', supported: true, note: 'Instant cut / concat (0.04s step in xfade mode)' },
  { id: 'crossfade', label: 'Crossfade', supported: true, note: 'FFmpeg xfade fade + acrossfade (2–16 shots)' },
  { id: 'slide', label: 'Slide Left', supported: true, note: 'FFmpeg xfade slideleft + acrossfade (2–16 shots)' },
  { id: 'wipe', label: 'Wipe Left', supported: true, note: 'FFmpeg xfade wipeleft + acrossfade (2–16 shots)' },
  { id: 'morph_zoom', label: 'Morph / Zoom Whip', supported: false, note: 'Not registered in buildTransitionConcatPlan' },
];

export const EMPTY_SELECTION: EditWorkspaceSelection = {
  type: 'none',
  elementIds: [],
  clipIds: [],
  sceneIds: [],
  trackIds: [],
  timeRanges: [],
  locked: false,
  lockedIds: [],
  sourceLabel: null,
  boundRevisionId: null,
};
