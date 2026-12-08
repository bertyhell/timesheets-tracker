import { useVirtualizer } from '@tanstack/react-virtual';

import './EventsTotalsTable.css';
import { parseISO } from 'date-fns';
import { useAtom } from 'jotai';
import { orderBy } from 'lodash-es';
import React, { useCallback, useMemo, useRef, useState } from 'react';

import {
  type ActiveStateEventInfoDto,
  type AutoTagEventInfoDto,
  type CalendarEventInfoDto,
  type GitCommitEventInfoDto,
  type FileEditEventInfoDto,
  type JiraEventInfoDto,
  type ProductiveEventInfoDto,
  type ProgramEventInfoDto,
  type TagEventInfoDto,
  type TimelineDto,
  type TimelineEventDto,
  type TimelineType,
  type WebsiteEventInfoDto,
} from '../../generated/api/types.gen';
import { formatDuration } from '../../helpers/format-duration';
import { appendToSearchTerm, matchesSearch } from '../../helpers/matches-search';
import { searchTermAtom } from '../../store/store';
import { contextMenuIcons } from '../ContextMenu/context-menu-icons';
import { ContextMenu } from '../ContextMenu/ContextMenu';
import { getColorForEvent } from '../Timeline/helpers/getColorForEvent';

interface SortDescriptor {
  column: string;
  direction: 'ascending' | 'descending';
}

interface EventsTotalsTableProps {
  events: TimelineEventDto[];
  timelineType: TimelineType;
  className?: string;
  onEditTag?: (eventId: string) => void;
}

interface TotalRow {
  id: string;
  category: string;
  color: string;
  durationMs: number;
  duration: string;
}

interface ContextMenuState {
  x: number;
  y: number;
  row: TotalRow;
  firstEventId: string;
}

const columns = [
  { id: 'category', title: 'Category', allowsSorting: true, width: undefined },
  { id: 'duration', title: 'Duration', width: 130, allowsSorting: true },
] as const;

const ROW_HEIGHT = 32;

function getCategoryLabel(event: TimelineEventDto, timelineType: TimelineType): string {
  const info = event.info;
  switch (timelineType) {
    case 'Program':
      return (info as ProgramEventInfoDto).programName;
    case 'ActiveState':
      return (info as ActiveStateEventInfoDto).isActive ? 'Active' : 'Inactive';
    case 'Tag':
      return (info as TagEventInfoDto).tagNameName;
    case 'AutoTag':
      return (info as AutoTagEventInfoDto).tagNameTitle;
    case 'Website':
      return (info as WebsiteEventInfoDto).websiteTitle;
    case 'Calendar':
      return (info as CalendarEventInfoDto).summary;
    case 'GitCommit':
      return (info as GitCommitEventInfoDto).repoName;
    case 'Productive': {
      const productive = info as ProductiveEventInfoDto;
      const parts = [productive.serviceProject, productive.serviceName].filter(Boolean);
      return parts.length > 0 ? parts.join(' – ') : 'Unknown';
    }
    case 'Jira': {
      // Grouped per ticket: "how long was I on ABC-123 today" is the number this table exists for.
      const jira = info as JiraEventInfoDto;
      return jira.jiraSummary ? `${jira.jiraIssueKey}: ${jira.jiraSummary}` : jira.jiraIssueKey;
    }
    case 'FileEdit':
      // Grouped per file: "how long was I in this file today" is the number this table exists for.
      return (info as FileEditEventInfoDto).filePath;
    default:
      return 'Unknown';
  }
}

export function EventsTotalsTable({
  events,
  timelineType,
  className,
  onEditTag,
}: EventsTotalsTableProps) {
  const [searchTerm, setSearchTerm] = useAtom(searchTermAtom);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: 'duration',
    direction: 'descending',
  });

  const parentRef = useRef<HTMLDivElement>(null);

  const sortedTotals: TotalRow[] = useMemo(() => {
    const filtered = searchTerm.trim()
      ? events.filter((e) => matchesSearch(e, searchTerm))
      : events;

    const map = new Map<string, { durationMs: number; color: string }>();
    const fakeTimelineDto = { timelineType } as unknown as TimelineDto;
    for (const event of filtered) {
      const category = getCategoryLabel(event, timelineType);
      const durationMs = parseISO(event.endedAt).getTime() - parseISO(event.startedAt).getTime();
      const existing = map.get(category);
      const color = existing?.color ?? getColorForEvent(fakeTimelineDto, event);
      map.set(category, { durationMs: (existing?.durationMs ?? 0) + durationMs, color });
    }

    const rows: TotalRow[] = Array.from(map.entries()).map(([category, { durationMs, color }]) => ({
      id: category,
      category,
      color,
      durationMs,
      duration: formatDuration(durationMs / 1000),
    }));

    return orderBy(
      rows,
      [(row) => (sortDescriptor.column === 'duration' ? row.durationMs : row.category)],
      [sortDescriptor.direction === 'descending' ? 'desc' : 'asc']
    );
  }, [events, timelineType, searchTerm, sortDescriptor.column, sortDescriptor.direction]);

  const getItemKey = useCallback(
    (index: number) => sortedTotals[index]?.id ?? index,
    [sortedTotals]
  );

  const virtualizer = useVirtualizer({
    count: sortedTotals.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
    getItemKey,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const paddingTop = virtualItems.length > 0 ? (virtualItems[0]?.start ?? 0) : 0;
  const paddingBottom =
    virtualItems.length > 0 ? totalSize - (virtualItems[virtualItems.length - 1]?.end ?? 0) : 0;

  const handleSort = (columnId: string) => {
    setSortDescriptor((prev) => ({
      column: columnId,
      direction:
        prev.column === columnId && prev.direction === 'ascending' ? 'descending' : 'ascending',
    }));
  };

  const isTagTimeline = timelineType === 'Tag' || timelineType === 'AutoTag';

  const handleRowContextMenu = (e: React.MouseEvent, row: TotalRow) => {
    if (!isTagTimeline) return;
    e.preventDefault();
    const firstEvent = events.find((ev) => getCategoryLabel(ev, timelineType) === row.category);
    if (!firstEvent) return;
    setContextMenu({ x: e.clientX, y: e.clientY, row, firstEventId: firstEvent.id });
  };

  const grandTotalMs = useMemo(
    () => sortedTotals.reduce((sum, row) => sum + row.durationMs, 0),
    [sortedTotals]
  );

  return (
    <div className={`c-events-totals-table${className ? ` ${className}` : ''}`}>
      <div className="c-events-section-header">
        <div className="c-events-section-header__title">
          <span>Totals</span>
          {sortedTotals.length > 0 && (
            <span className="c-events-count-badge">{sortedTotals.length}</span>
          )}
        </div>
      </div>
      <div ref={parentRef} className="c-events-totals-table__scroll">
        <table className="c-table" aria-label="Timeline event totals">
          <colgroup>
            <col style={{ width: '36px' }} />
            {columns.map((col) => (
              <col key={col.id} style={{ width: col.width ? `${col.width}px` : undefined }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th style={{ width: '36px' }}></th>
              {columns.map((col) => (
                <th
                  key={col.id}
                  aria-sort={
                    sortDescriptor.column === col.id
                      ? sortDescriptor.direction === 'ascending'
                        ? 'ascending'
                        : 'descending'
                      : col.allowsSorting
                        ? 'none'
                        : undefined
                  }
                >
                  {col.allowsSorting ? (
                    <button className="c-table-sort-btn" onClick={() => handleSort(col.id)}>
                      {col.title}
                      {sortDescriptor.column === col.id && (
                        <span aria-hidden="true">
                          {sortDescriptor.direction === 'ascending' ? ' ↑' : ' ↓'}
                        </span>
                      )}
                    </button>
                  ) : (
                    col.title
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paddingTop > 0 && (
              <tr aria-hidden="true">
                <td colSpan={columns.length + 1} style={{ height: paddingTop, padding: 0 }} />
              </tr>
            )}
            {virtualItems.map((virtualRow) => {
              const row = sortedTotals[virtualRow.index];
              return (
                <tr
                  key={virtualRow.key}
                  style={{ height: ROW_HEIGHT }}
                  aria-selected={selectedKey === row.id}
                  className={selectedKey === row.id ? 'is-selected' : undefined}
                  onClick={() => setSelectedKey(row.id)}
                  onContextMenu={(e) => handleRowContextMenu(e, row)}
                  onDoubleClick={() =>
                    setSearchTerm((current) => appendToSearchTerm(current, row.category))
                  }
                >
                  <td style={{ padding: '0 0 0 8px' }}>
                    <span
                      className="block h-5 w-5 rounded-md"
                      style={{ backgroundColor: row.color }}
                    />
                  </td>
                  {columns.map((col) => (
                    <td key={col.id}>{String(row[col.id as keyof TotalRow] ?? '')}</td>
                  ))}
                </tr>
              );
            })}
            {paddingBottom > 0 && (
              <tr aria-hidden="true">
                <td colSpan={columns.length + 1} style={{ height: paddingBottom, padding: 0 }} />
              </tr>
            )}
          </tbody>
          {sortedTotals.length > 0 && (
            <tfoot>
              <tr className="c-table-total-row">
                <td></td>
                <td>Total</td>
                <td>{formatDuration(grandTotalMs / 1000)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {sortedTotals.length === 0 && <div className="c-table-empty">No events</div>}
      {contextMenu && (
        <ContextMenu
          position={contextMenu}
          items={[
            {
              label: 'Edit tag',
              icon: contextMenuIcons.edit,
              onClick: () => onEditTag?.(contextMenu.firstEventId),
            },
            {
              label: 'Copy name',
              icon: contextMenuIcons.copy,
              onClick: () => navigator.clipboard.writeText(contextMenu.row.category),
            },
            {
              label: 'Copy duration',
              icon: contextMenuIcons.duration,
              onClick: () => navigator.clipboard.writeText(contextMenu.row.duration),
            },
          ]}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
