import {
  type QueryObserverResult,
  type RefetchOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  addHours,
  addMilliseconds,
  addMinutes,
  differenceInMilliseconds,
  endOfDay,
  format,
  parseISO,
  roundToNearestMinutes,
  startOfDay,
  subHours,
  subMinutes,
} from 'date-fns';
import { clamp, maxBy, minBy } from 'lodash-es';
import { ChevronLeft, ChevronRight, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import React, {
  type FC,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Modal } from 'react-responsive-modal';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';

import type { ProminentCondition } from '../Timeline/helpers/getMostProminentConditions';

import { deleteTagsInRange } from '../../api/tags';
import { ROUTE_PARTS } from '../../App';
import {
  type AutoTagEventInfoDto,
  type CalendarEventInfoDto,
  type TagEventInfoDto,
  type TimelineDto,
  type TimelineEventDto,
  type TimelinesControllerFindAllEventsResponse,
  type TimelineWithEventsDto,
} from '../../generated/api';
import {
  tagNamesControllerCountOptions,
  tagNamesControllerCreateMutation,
  tagsControllerCreateMutation,
  tagsControllerUpdateMutation,
  timelinesControllerFindAllEventsQueryKey,
} from '../../generated/api/@tanstack/react-query.gen';
import { getOverlappingAutoTagNotes } from '../../helpers/get-overlapping-auto-tag-notes';
import { isApproxEqual } from '../../helpers/is-approx-equal';
import { type TagName } from '../../types/types';
import Button, { ButtonVariant } from '../Button/Button';
import { GrowAutoTagsModal } from '../GrowAutoTagsModal/GrowAutoTagsModal';
import { cutEventsOutOfRange } from '../Timeline/helpers/cutEventsOutOfRange';
import { prepareEvents, type PreparedEvent } from '../Timeline/helpers/prepareEvents';
import Timeline from '../Timeline/Timeline';
import { TimelineType } from '../Timeline/Timeline.types';
import { TimelineRuler } from '../Timeline/TimelineRuler';

// Default visible window when opening the timelines view: 8:00 - 19:00
const DEFAULT_VIEW_START_HOUR = 8;
const DEFAULT_VIEW_END_HOUR = 19;
const DEFAULT_VIEW_START = DEFAULT_VIEW_START_HOUR / 24;
const DEFAULT_VIEW_END = DEFAULT_VIEW_END_HOUR / 24;

interface TimelinesViewerProps {
  timelineInfos: TimelineDto[] | undefined;
  timelinesWithEvents?: Array<TimelineWithEventsDto> | undefined;
  viewDate: Date;
  selectedTimelineAndEvent?: {
    selectedTimelineId: string | null;
    selectedEventIds: string[];
  };
  setSelectedTimelineAndEvent: (newState: {
    selectedTimelineId: string | null;
    selectedEventIds: string[];
  }) => void;
  refetchTimelinesWithEvents: (
    options?: RefetchOptions
  ) => Promise<QueryObserverResult<Array<TimelineWithEventsDto>>>;
  onDeleteTags: (tagIds: string[]) => Promise<unknown>;
  onRefreshEvents: () => void;
}

const TIMELINE_MIN_HEIGHT = 40;
const TIMELINE_MAX_HEIGHT = 90;
const TIMELINE_BORDER_HEIGHT = 1;

/** Quarter-hour grid, the same spacing the timelines draw their minor ticks at. */
const SNAP_GRID_MS = 15 * 60 * 1000;

interface PendingRangeDelete {
  startedAt: Date;
  endedAt: Date;
  deletedCount: number;
  shortenedCount: number;
  splitCount: number;
}

/** Shared empty array, so timelines without events keep a stable prop identity across renders. */
const NO_EVENTS: PreparedEvent[] = [];

export const TimelinesViewer: FC<TimelinesViewerProps> = ({
  timelineInfos,
  timelinesWithEvents,
  viewDate,
  selectedTimelineAndEvent,
  setSelectedTimelineAndEvent,
  refetchTimelinesWithEvents,
  onDeleteTags,
  onRefreshEvents,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const ZOOM_FACTOR = 0.7;
  const MIN_SPAN = 0.0007; // ~60 seconds minimum visible window

  const [activeSelectionTimeline, setActiveSelectionTimeline] = useState<string | null>(null);
  const [isGrowAutoTagsOpen, setIsGrowAutoTagsOpen] = useState(false);
  const [pendingRangeDelete, setPendingRangeDelete] = useState<PendingRangeDelete | null>(null);
  const allEvents = useMemo(
    () => timelinesWithEvents?.flatMap((timelineWithEvents) => timelineWithEvents.events),
    [timelinesWithEvents]
  );
  // Timestamps, labels and colours are worked out once per data load here rather than per bar on
  // every zoom or pan tick, which is what the timelines spent most of their render time on.
  const preparedEventsByTimelineId = useMemo(() => {
    const byTimelineId = new Map<string, PreparedEvent[]>();
    (timelineInfos || []).forEach((timelineInfo) => {
      const events = timelinesWithEvents?.find(
        (timelineWithEvents) => timelineWithEvents.id === timelineInfo.id
      )?.events;
      if (!events?.length) return;
      byTimelineId.set(timelineInfo.id, prepareEvents(timelineInfo, events));
    });
    return byTimelineId;
  }, [timelineInfos, timelinesWithEvents]);

  const selectedTimeline: TimelineWithEventsDto | null = useMemo(
    () =>
      timelinesWithEvents?.find(
        (timelinesWithEvent) =>
          timelinesWithEvent.id === selectedTimelineAndEvent?.selectedTimelineId
      ) || null,
    [timelinesWithEvents, selectedTimelineAndEvent?.selectedTimelineId]
  );
  const selectedEventIds: string[] = useMemo(
    () => selectedTimelineAndEvent?.selectedEventIds ?? [],
    [selectedTimelineAndEvent?.selectedEventIds]
  );
  const eventBounds = useMemo(() => {
    const firstEvent = minBy(allEvents || [], (event: TimelineEventDto) =>
      new Date(event.startedAt).getTime()
    );
    const lastEvent = maxBy(allEvents || [], (event: TimelineEventDto) =>
      new Date(event.endedAt).getTime()
    );
    if (!firstEvent || !lastEvent) return null;
    return { start: parseISO(firstEvent.startedAt), end: parseISO(lastEvent.endedAt) };
  }, [allEvents]);

  // Bounds used by "zoom to fit events": all-day events span the whole day and
  // would make the fit useless, so they are ignored here.
  const timedEventBounds = useMemo(() => {
    const timedEvents = (allEvents || []).filter(
      (event: TimelineEventDto) => !(event.info as CalendarEventInfoDto)?.allDay
    );
    const firstEvent = minBy(timedEvents, (event: TimelineEventDto) =>
      new Date(event.startedAt).getTime()
    );
    const lastEvent = maxBy(timedEvents, (event: TimelineEventDto) =>
      new Date(event.endedAt).getTime()
    );
    if (!firstEvent || !lastEvent) return null;
    return { start: parseISO(firstEvent.startedAt), end: parseISO(lastEvent.endedAt) };
  }, [allEvents]);

  const { minTime, maxTime } = useMemo(
    () => ({
      minTime: eventBounds ? subHours(eventBounds.start, 1) : startOfDay(new Date()),
      maxTime: eventBounds ? addHours(eventBounds.end, 1) : endOfDay(viewDate),
    }),
    [eventBounds, viewDate]
  );

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const [selectionStartPercent, setSelectionStartPercent] = useState<number | null>(null);
  const [selectionMovePercent, setSelectionMovePercent] = useState<number | null>(null);
  const [selectionEndPercent, setSelectionEndPercent] = useState<number | null>(null);
  const [hoverPercent, setHoverPercent] = useState<number | null>(null);

  // Full day is the zoom boundary — viewStart/viewEnd are fractions of the full day
  const dayStart = useMemo(() => startOfDay(viewDate), [viewDate]);
  const dayEnd = useMemo(() => endOfDay(viewDate), [viewDate]);
  const dayWindowMs = useMemo(() => differenceInMilliseconds(dayEnd, dayStart), [dayStart, dayEnd]);

  // Zoom/pan state: fractions [0,1] of the full minTime–maxTime window
  const [viewStart, setViewStart] = useState(DEFAULT_VIEW_START);
  const [viewEnd, setViewEnd] = useState(DEFAULT_VIEW_END);

  // Visible (zoomed) time window
  const visibleMinTime = useMemo(
    () => addMilliseconds(dayStart, viewStart * dayWindowMs),
    [dayStart, viewStart, dayWindowMs]
  );
  const visibleMaxTime = useMemo(
    () => addMilliseconds(dayStart, viewEnd * dayWindowMs),
    [dayStart, viewEnd, dayWindowMs]
  );
  const visibleWindowMs = differenceInMilliseconds(visibleMaxTime, visibleMinTime);

  const selectionStartTime = addMilliseconds(
    visibleMinTime,
    (visibleWindowMs / 100) * (selectionStartPercent || 0)
  );
  const selectionEndTime = addMilliseconds(
    visibleMinTime,
    (visibleWindowMs / 100) * (selectionEndPercent || 0)
  );

  const [isDragging, setIsDragging] = useState(false);
  const viewStartRef = useRef(DEFAULT_VIEW_START);
  const viewEndRef = useRef(DEFAULT_VIEW_END);
  const timelinesContainerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startX: number;
    trackWidth: number;
    startViewStart: number;
    startViewEnd: number;
  } | null>(null);

  // Track whether we've already auto-zoomed to the event range for the current date
  const initialZoomSetForDate = useRef<string | null>(null);

  const selection = useMemo(
    () =>
      selectionStartPercent && (selectionEndPercent || selectionMovePercent)
        ? {
            start: Math.min(
              selectionStartPercent,
              (selectionEndPercent || selectionMovePercent) as number
            ),
            end: Math.max(
              selectionStartPercent,
              (selectionEndPercent || selectionMovePercent) as number
            ),
          }
        : null,
    [selectionStartPercent, selectionEndPercent, selectionMovePercent]
  );

  // Snap targets as timestamps rather than percentages of the visible window: there is one per
  // event edge, and keeping them in time space means zooming and panning do not rebuild the list.
  const eventSnapTimesMs = useMemo(() => {
    const points = new Set<number>();
    preparedEventsByTimelineId.forEach((events) => {
      events.forEach((event) => {
        points.add(event.startMs);
        points.add(event.endMs);
      });
    });
    for (let ms = dayStart.getTime(); ms <= dayEnd.getTime(); ms += SNAP_GRID_MS) points.add(ms);
    return Array.from(points);
  }, [preparedEventsByTimelineId, dayStart, dayEnd]);

  // The clock tick only appends one point, so it does not rebuild the list above every 30 seconds
  const snapPointTimesMs = useMemo(
    () => [...eventSnapTimesMs, now.getTime()],
    [eventSnapTimesMs, now]
  );

  const { mutateAsync: updateTag } = useMutation({ ...tagsControllerUpdateMutation() });

  const { mutateAsync: createTagName } = useMutation({ ...tagNamesControllerCreateMutation() });
  const { mutateAsync: createTag } = useMutation({ ...tagsControllerCreateMutation() });

  const { refetch: refetchTagNamesCount } = useQuery({
    ...tagNamesControllerCountOptions(),
  });

  // Reset zoom to the default 8:00-19:00 window when the date changes
  useEffect(() => {
    initialZoomSetForDate.current = null;
    setZoom(DEFAULT_VIEW_START, DEFAULT_VIEW_END);
  }, [viewDate]);

  // Auto-zoom to the event range the first time events load for a date
  useEffect(() => {
    const hasEvents = timelinesWithEvents?.some((t) => t.events && t.events.length > 0);
    if (!hasEvents) return;
    const dateKey = viewDate.toISOString().slice(0, 10);
    if (initialZoomSetForDate.current === dateKey) return;
    initialZoomSetForDate.current = dateKey;
    // Keep the default 8:00-19:00 window, widened when events fall outside it
    const newStart = Math.max(
      0,
      Math.min(DEFAULT_VIEW_START, differenceInMilliseconds(minTime, dayStart) / dayWindowMs)
    );
    const newEnd = Math.min(
      1,
      Math.max(DEFAULT_VIEW_END, differenceInMilliseconds(maxTime, dayStart) / dayWindowMs)
    );
    if (newStart < newEnd) setZoom(newStart, newEnd);
  }, [timelinesWithEvents]);

  const setZoom = useCallback((start: number, end: number) => {
    viewStartRef.current = start;
    viewEndRef.current = end;
    setViewStart(start);
    setViewEnd(end);
  }, []);

  // Pan the view by a fraction of the currently visible span
  const panBy = useCallback(
    (deltaFraction: number) => {
      const span = viewEndRef.current - viewStartRef.current;
      let newStart = viewStartRef.current + deltaFraction;
      let newEnd = newStart + span;
      if (newStart < 0) {
        newStart = 0;
        newEnd = span;
      }
      if (newEnd > 1) {
        newEnd = 1;
        newStart = 1 - span;
      }
      setZoom(newStart, newEnd);
    },
    [setZoom]
  );

  // Zoom around a focal point, expressed as a fraction [0,1] of the full day
  const zoomAtFocal = useCallback(
    (focal: number, fractionInTrack: number, factor: number) => {
      const currentSpan = viewEndRef.current - viewStartRef.current;
      const newSpan = Math.max(MIN_SPAN, Math.min(1, currentSpan * factor));

      let newStart = focal - fractionInTrack * newSpan;
      let newEnd = focal + (1 - fractionInTrack) * newSpan;

      if (newStart < 0) {
        newEnd = Math.min(1, newEnd - newStart);
        newStart = 0;
      }
      if (newEnd > 1) {
        newStart = Math.max(0, newStart - (newEnd - 1));
        newEnd = 1;
      }
      setZoom(newStart, newEnd);
    },
    [setZoom]
  );

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (!timelinesContainerRef.current) {
        return;
      }
      e.preventDefault();
      const rect = timelinesContainerRef.current.getBoundingClientRect();
      const gutterEl = timelinesContainerRef.current.querySelector(
        '.c-timeline-ruler__gutter'
      ) as HTMLElement | null;
      const gutterWidth = gutterEl ? gutterEl.offsetWidth : 112;
      const trackWidth = rect.width - gutterWidth;
      if (trackWidth <= 0) return;

      // A trackpad pinch arrives as a wheel event with ctrlKey set by the browser.
      // A classic mouse wheel has no horizontal delta and comes in coarse steps
      // (line mode, or large whole-pixel jumps), so keep zooming for those too.
      const isPinch = e.ctrlKey || e.metaKey;
      const isMouseWheel =
        !isPinch && e.deltaX === 0 && (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 40);

      if (!isPinch && !isMouseWheel) {
        // Two-finger trackpad drag: pan the timeline
        const span = viewEndRef.current - viewStartRef.current;
        // Vertical scrolling on the timelines has no meaning, so use it for panning too
        const deltaPx = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        panBy((deltaPx / trackWidth) * span);
        return;
      }

      const mouseXInTrack = e.clientX - rect.left - gutterWidth;
      const fraction = Math.max(0, Math.min(1, mouseXInTrack / trackWidth));
      const focal = viewStartRef.current + fraction * (viewEndRef.current - viewStartRef.current);

      // Pinch deltas are continuous, so scale smoothly with the gesture instead of
      // applying the fixed per-notch factor a mouse wheel gets.
      const factor = isPinch
        ? Math.exp(e.deltaY * 0.01)
        : e.deltaY < 0
          ? ZOOM_FACTOR
          : 1 / ZOOM_FACTOR;

      zoomAtFocal(focal, fraction, factor);
    },
    [panBy, zoomAtFocal]
  );

  // Fit the timeline rows to the available height: as many as possible, filling as much space as
  // possible. Rows shrink towards TIMELINE_MIN_HEIGHT to fit more, and grow up to
  // TIMELINE_MAX_HEIGHT to use up leftover space.
  const [availableTimelinesHeight, setAvailableTimelinesHeight] = useState<number | null>(null);
  useEffect(() => {
    const el = timelinesContainerRef.current;
    const scrollParent = el?.parentElement;
    if (!el || !scrollParent) return;

    const measure = () => {
      const rulerEl = el.querySelector('.c-timeline-ruler') as HTMLElement | null;
      const rulerHeight = rulerEl ? rulerEl.offsetHeight : 0;
      setAvailableTimelinesHeight(scrollParent.clientHeight - rulerHeight);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scrollParent);
    return () => observer.disconnect();
  }, []);

  const timelineHeight = useMemo(() => {
    const timelineCount = timelineInfos?.length || 0;
    if (!availableTimelinesHeight || !timelineCount) return null;
    // Each row adds a 1px bottom border on top of its --timeline-height (content-box)
    const heightPerTimeline = availableTimelinesHeight / timelineCount - TIMELINE_BORDER_HEIGHT;
    return clamp(Math.floor(heightPerTimeline), TIMELINE_MIN_HEIGHT, TIMELINE_MAX_HEIGHT);
  }, [availableTimelinesHeight, timelineInfos?.length]);

  // Non-passive wheel listener for zoom
  useEffect(() => {
    const el = timelinesContainerRef.current;
    if (!el) return;

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

  // Global mouse handlers for middle-mouse drag
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const { startX, trackWidth, startViewStart, startViewEnd } = dragRef.current;
      const span = startViewEnd - startViewStart;
      const deltaFraction = -((e.clientX - startX) / trackWidth) * span;
      let newStart = startViewStart + deltaFraction;
      let newEnd = startViewEnd + deltaFraction;
      if (newStart < 0) {
        newEnd = span;
        newStart = 0;
      }
      if (newEnd > 1) {
        newStart = 1 - span;
        newEnd = 1;
      }
      setZoom(newStart, newEnd);
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 1) {
        dragRef.current = null;
        setIsDragging(false);
      }
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [setZoom]);

  const handleTimelinesMiddleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 1) return;
    e.preventDefault();
    const el = timelinesContainerRef.current;
    if (!el) return;
    const gutterEl = el.querySelector('.c-timeline-ruler__gutter') as HTMLElement | null;
    const gutterWidth = gutterEl ? gutterEl.offsetWidth : 112;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      trackWidth: rect.width - gutterWidth,
      startViewStart: viewStartRef.current,
      startViewEnd: viewEndRef.current,
    };
    setIsDragging(true);
  }, []);

  const handleMouseDown = useCallback((timelineId: string, posX: number) => {
    setSelectionStartPercent(clamp(posX, 0, 100));
    setSelectionMovePercent(null);
    setSelectionEndPercent(null);
    setActiveSelectionTimeline(timelineId);
  }, []);

  const handleMouseMove = useCallback(
    (_timelineId: string, posX: number, hoverPosX: number | null) => {
      setHoverPercent(hoverPosX);
      if (!selectionStartPercent) {
        return;
      }
      if (selectionStartPercent && selectionEndPercent) {
        return;
      }
      setSelectionMovePercent(posX);
    },
    [selectionStartPercent, selectionEndPercent]
  );

  const handleMouseLeave = useCallback(() => {
    setHoverPercent(null);
  }, []);

  const handleMouseUp = useCallback(
    (timelineId: string, posX: number, eventId: string | null) => {
      if (isApproxEqual(posX, selectionStartPercent)) {
        setSelectionStartPercent(null);
        setSelectionEndPercent(null);
        setActiveSelectionTimeline(null);
        setSelectedTimelineAndEvent({
          selectedTimelineId: timelineId,
          selectedEventIds: eventId ? [eventId] : [],
        });
      } else if (selectionStartPercent !== null) {
        setSelectionEndPercent(clamp(posX, 0, 100));
        // A drag selection replaces any selected events, otherwise the tag dropdown stays hidden.
        setSelectedTimelineAndEvent({
          selectedTimelineId: timelineId,
          selectedEventIds: [],
        });
      }
    },
    [selectionStartPercent, setSelectedTimelineAndEvent]
  );

  const handleZoomIn = useCallback(() => {
    const focal = (viewStartRef.current + viewEndRef.current) / 2;
    const newSpan = Math.max(MIN_SPAN, (viewEndRef.current - viewStartRef.current) * ZOOM_FACTOR);
    let newStart = focal - newSpan / 2;
    let newEnd = focal + newSpan / 2;
    if (newStart < 0) {
      newEnd = Math.min(1, newEnd - newStart);
      newStart = 0;
    }
    if (newEnd > 1) {
      newStart = Math.max(0, newStart - (newEnd - 1));
      newEnd = 1;
    }
    setZoom(newStart, newEnd);
  }, [setZoom]);

  const handleZoomOut = useCallback(() => {
    const focal = (viewStartRef.current + viewEndRef.current) / 2;
    const newSpan = Math.min(1, (viewEndRef.current - viewStartRef.current) / ZOOM_FACTOR);
    let newStart = focal - newSpan / 2;
    let newEnd = focal + newSpan / 2;
    if (newStart < 0) {
      newEnd = Math.min(1, newEnd - newStart);
      newStart = 0;
    }
    if (newEnd > 1) {
      newStart = Math.max(0, newStart - (newEnd - 1));
      newEnd = 1;
    }
    setZoom(newStart, newEnd);
  }, [setZoom]);

  const handleZoomToFitEvents = useCallback(() => {
    if (!timedEventBounds) return;
    const paddedStart = subMinutes(timedEventBounds.start, 30);
    const paddedEnd = addMinutes(timedEventBounds.end, 30);
    const newStart = Math.max(0, differenceInMilliseconds(paddedStart, dayStart) / dayWindowMs);
    const newEnd = Math.min(1, differenceInMilliseconds(paddedEnd, dayStart) / dayWindowMs);
    if (newStart < newEnd) setZoom(newStart, newEnd);
  }, [timedEventBounds, dayStart, dayWindowMs, setZoom]);

  const handlePanLeft = useCallback(() => {
    const span = viewEndRef.current - viewStartRef.current;
    const newStart = Math.max(0, viewStartRef.current - span * 0.2);
    setZoom(newStart, newStart + span);
  }, [setZoom]);

  const handlePanRight = useCallback(() => {
    const span = viewEndRef.current - viewStartRef.current;
    const newEnd = Math.min(1, viewEndRef.current + span * 0.2);
    setZoom(newEnd - span, newEnd);
  }, [setZoom]);

  const handleCreateTagName = useCallback(
    async (data: { title: string; code: string; color: string }): Promise<TagName> => {
      return (await createTagName({
        body: {
          title: data.title,
          code: data.code || undefined,
          color: data.color,
        },
      })) as unknown as TagName;
    },
    [createTagName]
  );

  // The tag is added to the tag timeline optimistically so the bar shows up instantly,
  // the same way creating a tag from an auto tag does.
  const handleCreateTag = useCallback(
    async (tagName: TagName): Promise<void> => {
      // Carry over the notes of the auto tags the new tag overlaps with
      const note = getOverlappingAutoTagNotes(
        timelinesWithEvents,
        selectionStartTime,
        selectionEndTime
      ).join(', ');
      const body = {
        tagNameId: tagName.id,
        startedAt: selectionStartTime.toISOString(),
        endedAt: selectionEndTime.toISOString(),
        ...(note ? { note } : {}),
      };

      const queryKey = timelinesControllerFindAllEventsQueryKey({
        query: {
          startedAt: startOfDay(viewDate).toISOString(),
          endedAt: endOfDay(viewDate).toISOString(),
        },
      });

      // Cancel any in-flight refetches so they don't overwrite the optimistic update
      await queryClient.cancelQueries({ queryKey });

      // Snapshot the current data for rollback on error
      const previousData =
        queryClient.getQueryData<TimelinesControllerFindAllEventsResponse>(queryKey);

      const tagTimelineId = timelinesWithEvents?.find(
        (timelineWithEvents) => timelineWithEvents.type === TimelineType.Tag
      )?.id;

      // Show the new tag right away, using the tag name the user just picked
      if (tagTimelineId) {
        const optimisticEvent: TimelineEventDto = {
          id: 'optimistic-tag-' + crypto.randomUUID(),
          startedAt: body.startedAt,
          endedAt: body.endedAt,
          timelineId: tagTimelineId,
          info: {
            tagNameId: tagName.id,
            tagNameName: tagName.title,
            tagNameColor: tagName.color,
            tagNameCode: tagName.code,
            tagNameNote: tagName.note,
            note: note || null,
          } satisfies TagEventInfoDto,
        };
        queryClient.setQueryData<TimelinesControllerFindAllEventsResponse>(queryKey, (old) => {
          if (!old) return old;
          return old.map((timeline) =>
            timeline.id === tagTimelineId
              ? { ...timeline, events: [...timeline.events, optimisticEvent] }
              : timeline
          );
        });
      }

      // Close the tooltip by clearing the selection
      setSelectionStartPercent(null);
      setSelectionEndPercent(null);
      setSelectionMovePercent(null);
      setActiveSelectionTimeline(null);

      try {
        await createTag({ body });
        await Promise.all([refetchTimelinesWithEvents(), refetchTagNamesCount()]);
      } catch {
        // Roll back the optimistic tag if the save failed
        queryClient.setQueryData(queryKey, previousData);
        toast('Tag could not be created', { type: 'error' });
      }
    },
    [
      createTag,
      viewDate,
      queryClient,
      timelinesWithEvents,
      selectionStartTime,
      selectionEndTime,
      refetchTimelinesWithEvents,
      refetchTagNamesCount,
    ]
  );

  const handleTagResized = useCallback(
    async (tagId: string, newStartedAt: string, newEndedAt: string): Promise<void> => {
      const queryKey = timelinesControllerFindAllEventsQueryKey({
        query: {
          startedAt: startOfDay(viewDate).toISOString(),
          endedAt: endOfDay(viewDate).toISOString(),
        },
      });

      // Cancel any in-flight refetches so they don't overwrite the optimistic update
      await queryClient.cancelQueries({ queryKey });

      // Snapshot the current data for rollback on error
      const previousData =
        queryClient.getQueryData<TimelinesControllerFindAllEventsResponse>(queryKey);

      // Immediately update the cache so the bar stays where the user dropped it
      queryClient.setQueryData<TimelinesControllerFindAllEventsResponse>(queryKey, (old) => {
        if (!old) return old;
        return old.map((timeline) => ({
          ...timeline,
          events: timeline.events.map((event) =>
            event.id === tagId ? { ...event, startedAt: newStartedAt, endedAt: newEndedAt } : event
          ),
        }));
      });

      try {
        await updateTag({
          path: { id: tagId },
          body: { startedAt: newStartedAt, endedAt: newEndedAt },
        });
        await refetchTimelinesWithEvents();
      } catch {
        // Roll back the optimistic update if the save failed
        queryClient.setQueryData(queryKey, previousData);
      }
    },
    [viewDate, queryClient, updateTag, refetchTimelinesWithEvents]
  );

  const clearSelection = useCallback(() => {
    setSelectionStartPercent(null);
    setSelectionEndPercent(null);
    setSelectionMovePercent(null);
    setActiveSelectionTimeline(null);
  }, []);

  // Plain numbers, so the memo below does not rerun on every render for a fresh Date object
  const selectionStartMs = selectionStartTime.getTime();
  const selectionEndMs = selectionEndTime.getTime();

  // A finished drag selection on a tag timeline, with no tag bars selected: that is what Delete
  // clears. Selected tag bars take precedence, the tag timeline deletes those itself.
  const tagSelectionRange = useMemo(() => {
    if (selectionStartPercent === null || selectionEndPercent === null) return null;
    if (selectedEventIds.length) return null;
    const timeline = timelinesWithEvents?.find((t) => t.id === activeSelectionTimeline);
    if (timeline?.type !== TimelineType.Tag) return null;
    const startMs = Math.min(selectionStartMs, selectionEndMs);
    const endMs = Math.max(selectionStartMs, selectionEndMs);
    if (endMs <= startMs) return null;
    return { startMs, endMs, events: timeline.events };
  }, [
    selectionStartPercent,
    selectionEndPercent,
    selectedEventIds,
    timelinesWithEvents,
    activeSelectionTimeline,
    selectionStartMs,
    selectionEndMs,
  ]);

  useEffect(() => {
    if (!tagSelectionRange || pendingRangeDelete) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Only Delete: the tag search below the selection has focus, and Backspace is for typing
      if (e.key !== 'Delete') return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable)
      ) {
        // The selection tooltip focuses its tag search straight away, so Delete still counts
        // there as long as nothing has been typed into it
        const isEmptySelectionSearch =
          activeEl instanceof HTMLInputElement &&
          !activeEl.value &&
          !!activeEl.closest('.c-timeline__selection__tooltip--ended');
        if (!isEmptySelectionSearch) return;
      }
      const { startMs, endMs, events } = tagSelectionRange;
      const { deletedCount, shortenedCount, splitCount } = cutEventsOutOfRange(
        events,
        startMs,
        endMs
      );
      e.preventDefault();
      if (!deletedCount && !shortenedCount && !splitCount) {
        toast('There are no tags in the selection', { type: 'info' });
        return;
      }
      setPendingRangeDelete({
        startedAt: new Date(startMs),
        endedAt: new Date(endMs),
        deletedCount,
        shortenedCount,
        splitCount,
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tagSelectionRange, pendingRangeDelete]);

  const handleConfirmRangeDelete = useCallback(async () => {
    if (!pendingRangeDelete) return;
    const { startedAt, endedAt } = pendingRangeDelete;
    setPendingRangeDelete(null);
    clearSelection();

    const queryKey = timelinesControllerFindAllEventsQueryKey({
      query: {
        startedAt: startOfDay(viewDate).toISOString(),
        endedAt: endOfDay(viewDate).toISOString(),
      },
    });

    // Cancel any in-flight refetches so they don't overwrite the optimistic update
    await queryClient.cancelQueries({ queryKey });

    // Snapshot the current data for rollback on error
    const previousData =
      queryClient.getQueryData<TimelinesControllerFindAllEventsResponse>(queryKey);

    // Cut the range out of the tag timelines right away, the same way the api will
    queryClient.setQueryData<TimelinesControllerFindAllEventsResponse>(queryKey, (old) =>
      old?.map((timeline) =>
        timeline.type === TimelineType.Tag
          ? {
              ...timeline,
              events: cutEventsOutOfRange(timeline.events, startedAt.getTime(), endedAt.getTime())
                .events,
            }
          : timeline
      )
    );

    try {
      await deleteTagsInRange(startedAt.toISOString(), endedAt.toISOString());
      await refetchTimelinesWithEvents();
      toast('Tags in the selection were deleted', { type: 'success' });
    } catch {
      // Roll back the optimistic update if the delete failed
      queryClient.setQueryData(queryKey, previousData);
      toast('Tags in the selection could not be deleted', { type: 'error' });
    }
  }, [pendingRangeDelete, clearSelection, viewDate, queryClient, refetchTimelinesWithEvents]);

  const handleSetSelectedEventIds = useCallback(
    (eventIds: string[], timeline: TimelineDto) =>
      setSelectedTimelineAndEvent({
        selectedTimelineId: timeline.id,
        selectedEventIds: eventIds,
      }),
    [setSelectedTimelineAndEvent]
  );

  const handleSelectTimeline = useCallback(
    (timelineId: string) =>
      setSelectedTimelineAndEvent({
        selectedTimelineId: timelineId,
        selectedEventIds: [],
      }),
    [setSelectedTimelineAndEvent]
  );

  const handleDeleteTagsWithToast = useCallback(
    async (tagIds: string[]) => {
      await onDeleteTags(tagIds);
      toast(tagIds.length > 1 ? 'Tags were deleted' : 'Tag was deleted', { type: 'success' });
    },
    [onDeleteTags]
  );

  const handleEditTag = useCallback(
    (tagId: string) => {
      navigate('/' + ROUTE_PARTS.timelinesAndEvents + '/' + tagId + '/' + ROUTE_PARTS.edit);
    },
    [navigate]
  );

  const handleEditAutoTagRule = useCallback(
    (autoTagId: string) => {
      navigate(
        '/' +
          ROUTE_PARTS.manage +
          '/' +
          ROUTE_PARTS.autoTagRules +
          '/' +
          autoTagId +
          '/' +
          ROUTE_PARTS.edit
      );
    },
    [navigate]
  );

  const handleCreateTagFromEvent = useCallback(
    (startedAt: string, endedAt: string) => {
      const params = new URLSearchParams({ startedAt, endedAt });
      navigate(
        '/' + ROUTE_PARTS.timelinesAndEvents + '/' + ROUTE_PARTS.create + '?' + params.toString()
      );
    },
    [navigate]
  );

  // Creating a tag from an auto tag needs no extra input: the auto tag already knows
  // the tag name, the note and the time range, so the tag is created right away.
  // The tag is added to the tag timeline optimistically so the bar shows up instantly.
  const handleCreateTagFromAutoTagEvent = useCallback(
    async (event: TimelineEventDto): Promise<void> => {
      const info = event.info as AutoTagEventInfoDto;
      if (!info?.tagNameId) return;
      const note = info.tagNameNote?.trim();
      const body = {
        tagNameId: info.tagNameId,
        startedAt: event.startedAt,
        endedAt: event.endedAt,
        ...(note ? { note } : {}),
      };

      const queryKey = timelinesControllerFindAllEventsQueryKey({
        query: {
          startedAt: startOfDay(viewDate).toISOString(),
          endedAt: endOfDay(viewDate).toISOString(),
        },
      });

      // Cancel any in-flight refetches so they don't overwrite the optimistic update
      await queryClient.cancelQueries({ queryKey });

      // Snapshot the current data for rollback on error
      const previousData =
        queryClient.getQueryData<TimelinesControllerFindAllEventsResponse>(queryKey);

      const tagTimelineId = timelinesWithEvents?.find(
        (timelineWithEvents) => timelineWithEvents.type === TimelineType.Tag
      )?.id;

      // Show the new tag right away, using the tag name details the auto tag carries
      if (tagTimelineId) {
        const optimisticEvent: TimelineEventDto = {
          id: 'optimistic-tag-' + crypto.randomUUID(),
          startedAt: body.startedAt,
          endedAt: body.endedAt,
          timelineId: tagTimelineId,
          info: {
            tagNameId: info.tagNameId,
            tagNameName: info.tagNameTitle,
            tagNameColor: info.tagNameColor,
            tagNameCode: info.tagNameCode,
            tagNameNote: info.tagNameNote,
            note: note || null,
          } satisfies TagEventInfoDto,
        };
        queryClient.setQueryData<TimelinesControllerFindAllEventsResponse>(queryKey, (old) => {
          if (!old) return old;
          return old.map((timeline) =>
            timeline.id === tagTimelineId
              ? { ...timeline, events: [...timeline.events, optimisticEvent] }
              : timeline
          );
        });
      }

      try {
        await createTag({ body });
        await Promise.all([refetchTimelinesWithEvents(), refetchTagNamesCount()]);
        toast('Tag has been created', { type: 'success' });
      } catch {
        // Roll back the optimistic tag if the save failed
        queryClient.setQueryData(queryKey, previousData);
        toast('Tag could not be created', { type: 'error' });
      }
    },
    [
      createTag,
      viewDate,
      queryClient,
      timelinesWithEvents,
      refetchTimelinesWithEvents,
      refetchTagNamesCount,
    ]
  );

  const handleCreateAutoTagRuleFromEvent = useCallback(
    (conditions: ProminentCondition[]) => {
      const params = new URLSearchParams();
      if (conditions.length) {
        params.set('conditions', JSON.stringify(conditions));
      }
      navigate(
        '/' +
          ROUTE_PARTS.manage +
          '/' +
          ROUTE_PARTS.autoTagRules +
          '/' +
          ROUTE_PARTS.create +
          '?' +
          params.toString()
      );
    },
    [navigate]
  );

  const handleOpenGrowAutoTags = useCallback(() => setIsGrowAutoTagsOpen(true), []);

  const handleGrownTagsCopied = useCallback(
    () => refetchTimelinesWithEvents(),
    [refetchTimelinesWithEvents]
  );

  const renderTimelines = useMemo((): ReactNode | ReactNode[] => {
    if (timelineInfos?.length === 0) {
      return <div className="u-center">No timelines</div>;
    }
    return (timelineInfos || []).map((timelineInfo) => {
      return (
        <Timeline
          key={timelineInfo.id}
          timelineInfo={timelineInfo}
          events={preparedEventsByTimelineId.get(timelineInfo.id) ?? NO_EVENTS}
          minTime={visibleMinTime}
          maxTime={visibleMaxTime}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          selectionPercentages={activeSelectionTimeline === timelineInfo.id ? selection : null}
          isSelectionTooltipHidden={!!pendingRangeDelete}
          snapPointTimesMs={snapPointTimesMs}
          hoverPercent={hoverPercent}
          onCreateTagName={handleCreateTagName}
          onCreateTag={handleCreateTag}
          selectedEventIds={selectedEventIds}
          setSelectedEventIds={handleSetSelectedEventIds}
          isActive={selectedTimeline?.id === timelineInfo.id}
          onSelectTimeline={handleSelectTimeline}
          onTagResized={handleTagResized}
          onDeleteTags={handleDeleteTagsWithToast}
          onEditTag={handleEditTag}
          onEditAutoTagRule={handleEditAutoTagRule}
          onCreateTagFromEvent={handleCreateTagFromEvent}
          onCreateTagFromAutoTagEvent={handleCreateTagFromAutoTagEvent}
          onCreateAutoTagRuleFromEvent={handleCreateAutoTagRuleFromEvent}
          onGrowAutoTags={handleOpenGrowAutoTags}
          onRefreshEvents={onRefreshEvents}
        ></Timeline>
      );
    });
  }, [
    timelineInfos,
    preparedEventsByTimelineId,
    visibleMinTime,
    visibleMaxTime,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleMouseLeave,
    activeSelectionTimeline,
    selection,
    pendingRangeDelete,
    snapPointTimesMs,
    hoverPercent,
    handleCreateTagName,
    handleCreateTag,
    selectedEventIds,
    handleSetSelectedEventIds,
    selectedTimeline?.id,
    handleSelectTimeline,
    handleTagResized,
    handleDeleteTagsWithToast,
    handleEditTag,
    handleEditAutoTagRule,
    handleCreateTagFromEvent,
    handleCreateTagFromAutoTagEvent,
    handleCreateAutoTagRuleFromEvent,
    handleOpenGrowAutoTags,
    onRefreshEvents,
  ]);

  return (
    <div
      className="c-timelines"
      ref={timelinesContainerRef}
      onMouseDown={handleTimelinesMiddleMouseDown}
      style={
        {
          cursor: isDragging ? 'grabbing' : undefined,
          ...(timelineHeight ? { '--timeline-height': `${timelineHeight}px` } : {}),
        } as React.CSSProperties
      }
    >
      <TimelineRuler
        minTime={visibleMinTime}
        maxTime={visibleMaxTime}
        gutterContent={
          <div className="c-timeline-controls">
            <button
              className="c-timeline-controls__btn"
              onClick={handleZoomIn}
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn size={12} />
            </button>
            <button
              className="c-timeline-controls__btn"
              onClick={handleZoomOut}
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut size={12} />
            </button>
            <button
              className="c-timeline-controls__btn"
              onClick={handleZoomToFitEvents}
              disabled={!eventBounds}
              title="Zoom to fit events"
              aria-label="Zoom to fit events"
            >
              <Maximize size={12} />
            </button>
            <button
              className="c-timeline-controls__btn"
              onClick={handlePanLeft}
              title="Pan left"
              aria-label="Pan left"
            >
              <ChevronLeft size={12} />
            </button>
            <button
              className="c-timeline-controls__btn"
              onClick={handlePanRight}
              title="Pan right"
              aria-label="Pan right"
            >
              <ChevronRight size={12} />
            </button>
          </div>
        }
      />
      {renderTimelines}

      <Modal
        open={!!pendingRangeDelete}
        onClose={() => setPendingRangeDelete(null)}
        classNames={{ modal: 'c-delete-range-modal', closeButton: 'c-button c-button--small' }}
      >
        <h3>Delete tags in selection</h3>
        {pendingRangeDelete && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmRangeDelete();
            }}
          >
            <p className="mt-4">
              Delete all tags between{' '}
              <b>{format(roundToNearestMinutes(pendingRangeDelete.startedAt), 'HH:mm')}</b> and{' '}
              <b>{format(roundToNearestMinutes(pendingRangeDelete.endedAt), 'HH:mm')}</b>?
            </p>
            <ul className="mt-2 list-disc pl-6">
              {!!pendingRangeDelete.deletedCount && (
                <li>{pluralizeTags(pendingRangeDelete.deletedCount)} will be deleted</li>
              )}
              {!!pendingRangeDelete.shortenedCount && (
                <li>{pluralizeTags(pendingRangeDelete.shortenedCount)} will be shortened</li>
              )}
              {!!pendingRangeDelete.splitCount && (
                <li>{pluralizeTags(pendingRangeDelete.splitCount)} will be split in two</li>
              )}
            </ul>
            <p className="mt-2">This cannot be undone.</p>
            <div className="flex flex-row justify-end gap-2 mt-6">
              <Button
                type="button"
                onClick={() => setPendingRangeDelete(null)}
                variant={ButtonVariant.Secondary}
              >
                Cancel
              </Button>
              <Button type="submit" variant={ButtonVariant.Primary}>
                Delete
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <GrowAutoTagsModal
        open={isGrowAutoTagsOpen}
        onClose={() => setIsGrowAutoTagsOpen(false)}
        timelineInfos={timelineInfos}
        timelinesWithEvents={timelinesWithEvents}
        onTagsChanged={handleGrownTagsCopied}
      />
    </div>
  );
};

function pluralizeTags(count: number): string {
  return count === 1 ? '1 tag' : `${count} tags`;
}
