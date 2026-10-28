import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { clearAllRecentProjects, getRecentProjects, removeRecentProject, toggleFavoriteProject } from '../project/recentProjects';
import { actionForRecentKey, nextRecentIndex } from '../project/recentProjectsNav';

interface HomeProps {
  setScreen: (s: Screen) => void;
  onNewProject: () => void;
}

function displayName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.json$/i, '');
}

function parentFolder(path: string): string {
  const segments = path.split(/[\\/]/);
  if (segments.length < 2) return '';
  return segments[segments.length - 2];
}

function relativeTime(epochMs: number): string {
  const diff = Date.now() - epochMs;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

type SortMode = 'recent' | 'name';

export function Home({ setScreen, onNewProject }: HomeProps) {
  const { mode, state, busy, failure, openProject, openProjectByPath } = useProject();
  const [recentVersion, setRecentVersion] = useState(0);
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const recent = getRecentProjects();
  const favorites = recent.filter((e) => e.favorite);
  const recents = recent
    .filter((e) => !e.favorite)
    .filter((e) => {
      if (!searchQuery) return true;
      return displayName(e.path).toLowerCase().includes(searchQuery.toLowerCase());
    })
    .sort((a, b) =>
      sortMode === 'name'
        ? displayName(a.path).localeCompare(displayName(b.path))
        : b.lastOpened - a.lastOpened,
    );
  const hasClearableRecents = recents.length > 0;
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());

  const handleRecentClick = async (path: string) => {
    const ok = await openProjectByPath(path);
    if (ok) {
      setScreen('Studio');
    } else {
      setRecentVersion((v) => v + 1);
    }
  };

  useEffect(() => {
    if (focusedPath) {
      rowRefs.current.get(focusedPath)?.focus();
    }
  }, [focusedPath]);

  const handleListKeyDown = useCallback(
    (paths: string[]) => (e: KeyboardEvent<HTMLUListElement>) => {
      const action = actionForRecentKey(e);
      if (action.kind === 'ignore') return;
      const currentIdx = focusedPath ? paths.indexOf(focusedPath) : -1;
      if (action.kind === 'move') {
        const nextIdx = nextRecentIndex(currentIdx, action.direction, paths.length);
        if (nextIdx >= 0) setFocusedPath(paths[nextIdx]);
      } else if (action.kind === 'activate' && focusedPath) {
        void handleRecentClick(focusedPath);
      }
    },
    [focusedPath],
  );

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

  // recentVersion is read to force re-render after a stale-entry removal.
  void recentVersion;

  return (
    <div className="Home">
      <h1>{mode === 'native' ? 'Project' : 'Browser Demo'}</h1>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} />}
      <EmptyState message={state ? `Open: ${state.project_path ?? 'untitled'}` : 'No project open.'} />
      <div className="Home-actions">
        <Button primary onClick={onNewProject} disabled={busy}>New Project</Button>
        <Button onClick={async () => { const ok = await openProject(); if (ok) setScreen('Studio'); }} disabled={busy}>Open Project</Button>
        <Button onClick={() => setScreen('Studio')} disabled={state === null}>Studio</Button>
        <Button onClick={() => setScreen('Import')}>Import Footage</Button>
        <Button onClick={() => setScreen('OneTap')}>One Tap</Button>
      </div>
      {recent.length === 0 ? (
        <div className="RecentProjects">
          <h2>Recent Projects</h2>
          <EmptyState message="No recent projects yet. Open or create a project to see it here." />
        </div>
      ) : (
        <>
          {favorites.length > 0 && (
            <div className="FavoriteProjects">
              <h2>Favorites</h2>
              <ul
                className="RecentProjects-list"
                role="listbox"
                aria-label="Favorite projects"
                onKeyDown={handleListKeyDown(favorites.map((e) => e.path))}
              >
                {favorites.map((entry) => (
                  <li key={entry.path} className="RecentProjects-row" role="option" aria-selected={focusedPath === entry.path}>
                    <button
                      type="button"
                      className="RecentProjects-star"
                      onClick={() => handleToggleFavorite(entry.path)}
                      aria-label="Remove from favorites"
                      title="Remove from favorites"
                      tabIndex={-1}
                    >★</button>
                    <button
                      type="button"
                      className={`RecentProjects-open${focusedPath === entry.path ? ' RecentProjects-focused' : ''}`}
                      disabled={busy}
                      onClick={() => void handleRecentClick(entry.path)}
                      ref={(el) => { if (el) rowRefs.current.set(entry.path, el); else rowRefs.current.delete(entry.path); }}
                    >
                      <span className="RecentProjects-name">{displayName(entry.path)}</span>
                      {parentFolder(entry.path) && (
                        <span className="RecentProjects-folder">{parentFolder(entry.path)}</span>
                      )}
                      <span className="RecentProjects-time">{relativeTime(entry.lastOpened)}</span>
                    </button>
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
              <input
                type="search"
                className="RecentProjects-search"
                placeholder="Search projects…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search recent projects"
              />
              <ul
                className="RecentProjects-list"
                role="listbox"
                aria-label="Recent projects"
                onKeyDown={handleListKeyDown(recents.map((e) => e.path))}
              >
                {recents.map((entry) => (
                  <li key={entry.path} className="RecentProjects-row" role="option" aria-selected={focusedPath === entry.path}>
                    <button
                      type="button"
                      className="RecentProjects-star"
                      onClick={() => handleToggleFavorite(entry.path)}
                      aria-label="Add to favorites"
                      title="Add to favorites"
                      tabIndex={-1}
                    >☆</button>
                    <button
                      type="button"
                      className={`RecentProjects-open${focusedPath === entry.path ? ' RecentProjects-focused' : ''}`}
                      disabled={busy}
                      onClick={() => void handleRecentClick(entry.path)}
                      ref={(el) => { if (el) rowRefs.current.set(entry.path, el); else rowRefs.current.delete(entry.path); }}
                    >
                      <span className="RecentProjects-name">{displayName(entry.path)}</span>
                      {parentFolder(entry.path) && (
                        <span className="RecentProjects-folder">{parentFolder(entry.path)}</span>
                      )}
                      <span className="RecentProjects-time">{relativeTime(entry.lastOpened)}</span>
                    </button>
                    {!entry.favorite && (
                      <button
                        type="button"
                        className="RecentProjects-remove"
                        onClick={() => handleRemove(entry.path)}
                        aria-label={`Remove ${displayName(entry.path)} from recent projects`}
                        title="Remove from recent projects"
                        tabIndex={-1}
                      >✕</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
