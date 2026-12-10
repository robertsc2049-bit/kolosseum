// DEV NOTE: What counts as a session trained, for moving a self-coached
// athlete on through their week and for noticing a break: one they logged
// something in. Opening a session, or starting it and leaving with nothing
// logged, isn't training. For a query whose FROM is the sessions table.
export const TRAINED_SESSION_SQL = `EXISTS (
  SELECT 1 FROM runtime_events trained WHERE trained.session_id = sessions.session_id
    AND trained.event->>'type' IN ('SET_LOG_REPORT', 'EXTRA_SET_REPORT', 'EXTRA_EXERCISE_REPORT', 'RPE_REPORT',
      'COMPLETE_STEP', 'COMPLETE_EXERCISE', 'COMPLETE_WORK_ITEM', 'PARTIAL_COMPLETE_WORK_ITEM'))`;
