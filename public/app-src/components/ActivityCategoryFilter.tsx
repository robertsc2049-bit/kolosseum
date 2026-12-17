import React, { useEffect, useState } from "react";

// eslint-disable-next-line import/no-unresolved
import { V1_ACTIVITIES } from "../../../shared/v1-boundary/v1ActivityRegistry.mjs";

// DEV NOTE: pure client-side filter over V1_ACTIVITIES - narrows which
// sports the picker shows based on a training-category choice. This is
// deliberately NOT a resolution/mapping mechanism: nothing here is
// persisted or submitted, and the athlete/coach always ends by picking one
// real activity_id from the same set every server-side validator already
// checks against (validateActivity/validateAthleteActivityId). The
// category->sport grouping below is evidence-based (NSCA/ACSM rep-range
// continuum cross-referenced against this codebase's own real programme
// template data for each activity), not a guess at each sport's public
// reputation - see the FULL-UI-84-adjacent plan/PR for the full reasoning.
// A sport can belong to more than one category (e.g. CrossFit under both
// Power and Strength & conditioning) since this is an inclusive filter,
// not an exclusive resolve.
export const CATEGORIES = [
  { id: "strength", label: "Strength" },
  { id: "body_composition", label: "Body composition" },
  { id: "conditioning", label: "Conditioning" },
  { id: "strength_and_conditioning", label: "Strength & conditioning" },
  { id: "power", label: "Power" },
  { id: "plyometric", label: "Plyometric" }
] as const;

export const CATEGORY_ACTIVITY_IDS: Record<string, readonly string[]> = {
  strength: [
    "powerlifting", "strongman", "american_football", "olympic_weightlifting",
    "wrestling", "judo", "brazilian_jiu_jitsu", "mma", "street_lifting", "grip_sport"
  ],
  body_composition: ["general_strength"],
  conditioning: [
    "hyrox", "football_soccer", "basketball", "rugby_sevens", "field_hockey",
    "ice_hockey", "cricket", "athletics", "swimming", "cycling", "rowing",
    "kayaking", "boxing", "muay_thai", "mma", "tennis", "triathlon"
  ],
  strength_and_conditioning: ["crossfit", "swimming", "rowing", "kayaking", "brazilian_jiu_jitsu"],
  power: [
    "crossfit", "rugby_union", "rugby_league", "football_soccer", "netball", "basketball",
    "rugby_sevens", "field_hockey", "ice_hockey", "volleyball", "cricket",
    "american_football", "athletics", "olympic_weightlifting", "boxing",
    "wrestling", "judo", "muay_thai", "mma", "tennis"
  ],
  plyometric: [
    "rugby_union", "rugby_league", "hyrox", "football_soccer", "netball", "basketball",
    "rugby_sevens", "field_hockey", "ice_hockey", "volleyball",
    "american_football", "athletics", "boxing", "muay_thai", "tennis"
  ]
};

// Not training for a sport (general_strength) comes first, whatever the
// category: most people a coach sees aren't.
const NO_SPORT = "general_strength";

export function sportOptionsForCategory(categoryId: string) {
  const ids = categoryId ? CATEGORY_ACTIVITY_IDS[categoryId] : undefined;
  const sports = ids && ids.length ? V1_ACTIVITIES.filter((activity) => ids.includes(activity.activity_id)) : V1_ACTIVITIES;
  const noSport = V1_ACTIVITIES.filter((activity) => activity.activity_id === NO_SPORT);
  // The rest A-Z, so a coach can find a sport in a list of 30-odd.
  const rest = sports
    .filter((activity) => activity.activity_id !== NO_SPORT)
    .slice()
    .sort((a, b) => a.display_label.localeCompare(b.display_label, "en-GB"));
  return [...noSport, ...rest];
}

export function ActivityCategoryFilter({
  value,
  onChange,
  sportLabel,
  categoryLabel = "Training category",
  allowEmptySport = false
}: {
  value: string;
  onChange: (activityId: string) => void;
  sportLabel: string;
  categoryLabel?: string;
  allowEmptySport?: boolean;
}) {
  const [category, setCategory] = useState("");

  function isValid(categoryId: string, activityId: string): boolean {
    if (activityId === "" && allowEmptySport) return true;
    return sportOptionsForCategory(categoryId).some((activity) => activity.activity_id === activityId);
  }

  // Category changed by the user: narrow the value if it no longer fits.
  // Nothing chosen yet stays unchosen - the picker never picks a sport itself.
  useEffect(() => {
    if (value !== "" && !isValid(category, value)) {
      const options = sportOptionsForCategory(category);
      onChange(allowEmptySport ? "" : (options[0]?.activity_id ?? value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  // Value changed externally (e.g. a parent resets it after submit): fall
  // back to "All sports" rather than leaving a stale/invalid category filter.
  useEffect(() => {
    if (category !== "" && !isValid(category, value)) setCategory("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const sportOptions = sportOptionsForCategory(category);

  return (
    <>
      <label className="field">
        <span>{categoryLabel}</span>
        <select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All sports</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{sportLabel}</span>
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {allowEmptySport || value === "" ? <option value="">Choose</option> : null}
          {sportOptions.map((activity) => (
            <option key={activity.activity_id} value={activity.activity_id}>{activity.display_label}</option>
          ))}
        </select>
      </label>
    </>
  );
}
