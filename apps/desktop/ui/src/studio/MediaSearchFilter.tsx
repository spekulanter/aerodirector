export type MediaContentFilter = 'all' | 'with_audio' | 'silent';
export type MediaResolutionFilter = 'all' | '4k' | '1080p';

interface MediaSearchFilterProps {
  value: string;
  onChange: (query: string) => void;
  contentFilter: MediaContentFilter;
  onContentFilterChange: (filter: MediaContentFilter) => void;
  resolutionFilter: MediaResolutionFilter;
  onResolutionFilterChange: (filter: MediaResolutionFilter) => void;
}

export function MediaSearchFilter({ value, onChange, contentFilter, onContentFilterChange, resolutionFilter, onResolutionFilterChange }: MediaSearchFilterProps) {
  return (
    <div style={{
      padding: 'var(--space-2, 8px)',
      borderBottom: '1px solid var(--color-border, #2b3a4d)',
      display: 'flex',
      flexDirection: 'column',
      gap: 'var(--space-2, 8px)',
    }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-2, 8px)',
      }}>
        <input
          type="text"
          placeholder="Search media…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '12px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: '#10151d',
            color: '#e8edf5',
            outline: 'none',
          }}
        />
        {value && (
          <button
            onClick={() => onChange('')}
            title="Clear search"
            style={{
              background: 'none',
              border: 'none',
              color: '#81c8db',
              cursor: 'pointer',
              fontSize: '14px',
              padding: '2px 6px',
            }}
          >
            ✕
          </button>
        )}
      </div>
      <div style={{
        display: 'flex',
        gap: 'var(--space-1, 4px)',
      }}>
        <button
          onClick={() => onContentFilterChange('all')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: contentFilter === 'all' ? '#81c8db' : '#10151d',
            color: contentFilter === 'all' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: contentFilter === 'all' ? '600' : '400',
          }}
        >
          All
        </button>
        <button
          onClick={() => onContentFilterChange('with_audio')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: contentFilter === 'with_audio' ? '#81c8db' : '#10151d',
            color: contentFilter === 'with_audio' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: contentFilter === 'with_audio' ? '600' : '400',
          }}
        >
          With Audio
        </button>
        <button
          onClick={() => onContentFilterChange('silent')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: contentFilter === 'silent' ? '#81c8db' : '#10151d',
            color: contentFilter === 'silent' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: contentFilter === 'silent' ? '600' : '400',
          }}
        >
          Silent
        </button>
      </div>
      <div style={{
        display: 'flex',
        gap: 'var(--space-1, 4px)',
      }}>
        <button
          onClick={() => onResolutionFilterChange('all')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: resolutionFilter === 'all' ? '#81c8db' : '#10151d',
            color: resolutionFilter === 'all' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: resolutionFilter === 'all' ? '600' : '400',
          }}
        >
          All
        </button>
        <button
          onClick={() => onResolutionFilterChange('4k')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: resolutionFilter === '4k' ? '#81c8db' : '#10151d',
            color: resolutionFilter === '4k' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: resolutionFilter === '4k' ? '600' : '400',
          }}
        >
          4K
        </button>
        <button
          onClick={() => onResolutionFilterChange('1080p')}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #2b3a4d',
            borderRadius: '4px',
            background: resolutionFilter === '1080p' ? '#81c8db' : '#10151d',
            color: resolutionFilter === '1080p' ? '#10151d' : '#e8edf5',
            cursor: 'pointer',
            fontWeight: resolutionFilter === '1080p' ? '600' : '400',
          }}
        >
          1080p
        </button>
      </div>
    </div>
  );
}
