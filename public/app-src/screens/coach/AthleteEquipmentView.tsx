import React, { useEffect, useState } from "react";

import { type JsonRecord, request } from "../../api/transport";
import { COACH_RELATIONSHIP_MUTATED_EVENT } from "./useConnectAthlete";

// What this athlete can train with, and which exercises on their current
// programme don't fit it. Nothing is swapped on a coach's programme, so the
// coach decides; the athlete sees the same exercises marked in their session.

type CannotDo = { exercise_id: string; name: string; missing: string[] };

export function AthleteEquipmentView({ athleteUserId }: { athleteUserId: string }) {
  const [data, setData] = useState<JsonRecord | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    const load = () => {
      request("GET", `/coach-workspace/athletes/${encodeURIComponent(athleteUserId)}/equipment`)
        .then((result) => { if (!cancelled) setData(result); })
        .catch(() => { /* an extra: the profile works without it */ });
    };
    load();
    document.addEventListener(COACH_RELATIONSHIP_MUTATED_EVENT, load);
    return () => {
      cancelled = true;
      document.removeEventListener(COACH_RELATIONSHIP_MUTATED_EVENT, load);
    };
  }, [athleteUserId]);

  if (!data) return null;
  const equipment = Array.isArray(data.equipment) ? data.equipment.map(String) : [];
  const cannotDo = Array.isArray(data.cannot_do) ? (data.cannot_do as CannotDo[]) : [];
  return (
    <div className="readiness-rule athlete-equipment-view" data-testid="coach-athlete-equipment">
      <p className="eyebrow">Equipment</p>
      <p>{data.given !== true ? "They haven't said what they have, so a full gym is assumed." : equipment.length ? equipment.join(", ") : "Bodyweight only"}</p>
      {cannotDo.length ? (
        <>
          <p>{`${cannotDo.length} exercise${cannotDo.length === 1 ? "" : "s"} on their programme need${cannotDo.length === 1 ? "s" : ""} kit they don't have:`}</p>
          <ul className="equipment-gaps">{cannotDo.map((entry) => <li key={entry.exercise_id}>{`${entry.name} (${entry.missing.join(", ").toLowerCase()})`}</li>)}</ul>
        </>
      ) : null}
    </div>
  );
}
