import { useState } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import {
  clearAllRecentProjects,
  displayName,
  getRecentProjects,
  parentFolder,
  relativeTime,
  removeRecentProject,
  toggleFavoriteProject,
} from '../project/recentProjects';

interface HomeProps {
  setScreen: (s: Screen) => void;
  onNewProject: () => void;
  onOpenProject: () => void;
  onOpenRecent: (path: string) => void;
}

type SortMode = 'recent' | 'name';

export function Home({ setScreen, onNewProject, onOpenProject, onOpenRecent }: HomeProps) {
  const { mode, state, busy, failure } = useProject();
  const [recentVersion, setRecentVersion] = useState(0);
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const recent = getRecentProjects();
  const favorites = recent.filter((e) => e.favorite);
  const recents = recent
    .filter((e) => !e.favorite)
    .filter((e) => {
      if (!searchQuery) return true;
      const query = searchQuery.toLowerCase();
      return (
        displayName(e.path).toLowerCase().includes(query) ||
        parentFolder(e.path).toLowerCase().includes(query)
      );
    })
    .sort((a, b) =>
      sortMode === 'name'
        ? displayName(a.path).localeCompare(displayName(b.path))
        : b.lastOpened - a.lastOpened,
    );
  // Keep the search controls mounted when a query has no matches so the user
  // can clear or change the filter.
  const hasClearableRecents = recent.some((entry) => !entry.favorite);

  const handleToggleFavorite = (path: string) => {
    toggleFavoriteProject(path);
    setRecentVersion((v) => v + 1);
  };

  const handleClearRecent = () => {
    clearAllRecentProjects();
    setRecentVersion((v) => v + 1);
  };

  const handleRemove = (path: string) => {
    if (recent.some((e) => e.path === path && e.favorite)) return;
    removeRecentProject(path);
    setRecentVersion((v) => v + 1);
  };

  const handleCopyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // Clipboard write is best-effort; do not surface or log the path.
    }
  };

  // recentVersion is read to force re-render after a stale-entry removal.
  void recentVersion;

  return (
    <div className="Home">
      <h1>{mode === 'native' ? 'Project' : 'Browser Demo'}</h1>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} />}
      <EmptyState message={state ? `Open: ${state.project_path ?? 'untitled'}` : 'No project open.'} />
      <div className="Home-actions">
        <Button primary onClick={onNewProject} disabled={busy}>New Project</Button>
        <Button onClick={onOpenProject} disabled={busy}>Open Project</Button>
        <Button onClick={() => setScreen('Studio')} disabled={state === null}>Studio</Button>
        <Button onClick={() => setScreen('Import')}>Import Footage</Button>
        <Button onClick={() => setScreen('OneTap')}>One Tap</Button>
      </div>
      {recent.length === 0 ? (
        <div className="RecentProjects">
          <h2>Recent Projects</h2>
          <EmptyState
            message="No recent projects yet. Open or create a project to see it here."
            actionLabel="Create Project"
            onAction={onNewProject}
          />
        </div>
      ) : (
        <>
          {favorites.length > 0 && (
            <div className="FavoriteProjects">
              <h2>Favorites</h2>
              <ul className="RecentProjects-list">
                {favorites.map((entry) => (
                  <li key={entry.path} className="RecentProjects-row">
                    <button
                      type="button"
                      className="RecentProjects-star"
                      onClick={() => handleToggleFavorite(entry.path)}
                      aria-label="Remove from favorites"
                      title="Remove from favorites"
                    >★</button>
                    <button
                      type="button"
                      className="RecentProjects-open"
                      disabled={busy}
                      onClick={() => onOpenRecent(entry.path)}
                    >
                      <span className="RecentProjects-name">{displayName(entry.path)}</span>
                      {parentFolder(entry.path) && (
                        <span className="RecentProjects-folder">{parentFolder(entry.path)}</span>
                      )}
                      <span className="RecentProjects-time">{relativeTime(entry.lastOpened)}</span>
                    </button>
                    <button
                      type="button"
                      className="RecentProjects-copy"
                      onClick={() => void handleCopyPath(entry.path)}
                      aria-label={`Copy path for ${displayName(entry.path)}`}
                      title="Copy path"
                    >⧉</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hasClearableRecents && (
            <div className="RecentProjects">
              <div className="RecentProjects-header">
                <h2>Recent Projects</h2>
                <label className="RecentProjects-sort-label" htmlFor="recent-sort">
                  Sort
                </label>
                <select
                  id="recent-sort"
                  className="RecentProjects-sort"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  aria-label="Sort recent projects"
                >
                  <option value="recent">Most Recent</option>
                  <option value="name">Name</option>
                </select>
                <button
                  type="button"
                  className="RecentProjects-clear"
                  onClick={handleClearRecent}
                >Clear All</button>
              </div>
              <div style={{ position: 'relative' }}>
                <input
                  type="search"
                  className="RecentProjects-search"
                  placeholder="Search projects…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search recent projects"
                  style={{ paddingRight: searchQuery ? '24px' : undefined }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    title="Clear search"
                    style={{
                      position: 'absolute',
                      right: '4px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '2px 4px',
                      fontSize: '14px',
                      lineHeight: 1,
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
              {searchQuery && recents.length === 0 ? (
                <p className="RecentProjects-empty">No matches for "{searchQuery}"</p>
              ) : (
              <ul className="RecentProjects-list">
                {recents.map((entry) => (
                  <li key={entry.path} className="RecentProjects-row">
                    <button
                      type="button"
                      className="RecentProjects-star"
                      onClick={() => handleToggleFavorite(entry.path)}
                      aria-label="Add to favorites"
                      title="Add to favorites"
                    >☆</button>
                    <button
                      type="button"
                      className="RecentProjects-open"
                      disabled={busy}
                      onClick={() => onOpenRecent(entry.path)}
                    >
                      <span className="RecentProjects-name">{displayName(entry.path)}</span>
                      {parentFolder(entry.path) && (
                        <span className="RecentProjects-folder">{parentFolder(entry.path)}</span>
                      )}
                      <span className="RecentProjects-time">{relativeTime(entry.lastOpened)}</span>
                    </button>
                    <button
                      type="button"
                      className="RecentProjects-copy"
                      onClick={() => void handleCopyPath(entry.path)}
                      aria-label={`Copy path for ${displayName(entry.path)}`}
                      title="Copy path"
                    >⧉</button>
                    {!entry.favorite && (
                      <button
                        type="button"
                        className="RecentProjects-remove"
                        onClick={() => handleRemove(entry.path)}
                        aria-label={`Remove ${displayName(entry.path)} from recent projects`}
                        title="Remove from recent projects"
                      >✕</button>
                    )}
                  </li>
                ))}
              </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
