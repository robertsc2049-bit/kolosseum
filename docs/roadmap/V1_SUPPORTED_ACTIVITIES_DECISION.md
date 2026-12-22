<!-- DEV NOTE: Developer documentation surface. This document explains repo behaviour or boundaries, but canonical law remains in the tracked contracts, guards, and tests. Keep docs aligned with executable checks. -->

# v1 Supported Activities Decision Record

## Status

Accepted.

Recorded at UTC: 2026-06-04T15:58:30Z

## Context

The v0 release lane is closed.

The v1 entry lane is open.

v0 release tag: v0.1.24

Immutable v0 release commit: 40cc391fcc92027dbcee8313dc571ea6557b8dec

v1 entry lane commit: 79eb2a5d194fa5c8776eeb04093889dc7f810f08

The v0.1.24 tag must not be moved, deleted, overwritten, or force-pushed.

This decision records v1 supported activities only. It does not implement registry expansion, templates, UI, auth, billing, proof, export, or commercial surfaces.

## Decision

v1 supported activities are locked to:

1. powerlifting
2. general_strength
3. rugby_union

These are the only supported activities for v1 unless a later explicit decision record replaces this one.

## Rationale

This is the tightest credible v1 set.

It preserves the current deterministic activity spine while allowing the coach-athlete product to become commercially usable without widening into too many sport-specific registries.

The set covers:

- powerlifting-specific strength programming
- general strength programming
- one concrete field/team sport pathway through rugby_union

This gives enough product proof to test the coach-athlete workflow, registry coverage, substitution behaviour, programme assignment, session execution, factual history, and coach review surfaces without exploding scope.

## Explicit v1 exclusions

The following activities are not supported in v1:

- strongman
- bodybuilding
- weightlifting
- combat sports
- running
- cycling
- swimming
- tactical or uniformed-force-specific activity packs
- youth-specific sport variants
- rehabilitation-specific activity packs
- additional team sports
- additional individual sports

These may be considered after v1 only through a new decision record, registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof.

## Product boundary

v1 is a coach-athlete product.

This decision does not add:

- organisations
- teams
- gyms
- units
- federations
- marketplace
- messaging
- full commercial dashboards
- gym access
- EPOS
- enterprise billing
- broad analytics
- media, merch, education, or event marketplace surfaces

## Registry implication

The v1 registry expansion target must cover the locked activity set only.

Registry work must include:

- activity registry coverage for powerlifting, general_strength, and rugby_union
- exercise registry coverage for the locked activity set
- equipment registry coverage for the locked activity set
- exercise-to-activity applicability
- movement pattern coverage
- substitution edge coverage
- programme template compatibility
- copy/legal boundary review
- deterministic registry law checks

No registry item may imply support for an excluded activity.

## Template implication

Programme templates for v1 must only target:

- powerlifting
- general_strength
- rugby_union

Templates must not imply support for excluded sports or broader organisation/gym/team products.

## Copy and claims boundary

Public and in-product copy may say that v1 supports powerlifting, general strength, and rugby union.

Copy must not claim support for strongman, bodybuilding, weightlifting, combat sports, tactical populations, youth sport, rehabilitation pathways, or broad team-sport coverage.

Copy must not describe the activity set as comprehensive, universal, complete for all sports, or suitable for every athlete.

## Guardrails

Do not alter v0 release tag.

Do not alter package version.

Do not create another release tag.

Do not change engine behaviour in this slice.

Do not add implementation code in this slice.

Do not add registry content in this slice.

Do not add templates in this slice.

Do not widen v1 beyond the locked activity set.

## Next lane

The next lane is v1 registry expansion target planning.

That lane must define the exact registry coverage required for:

- powerlifting
- general_strength
- rugby_union

No implementation slice should begin until the registry expansion target is accepted.

## Amendment - strongman activated as v1's fourth locked activity

Status: Accepted.

This amendment supersedes the "Explicit v1 exclusions" listing of strongman above and the strongman line of the "Copy and claims boundary" section above. It does not rewrite that historical text; it records that the exclusion no longer holds.

v1 supported activities are now locked to:

1. powerlifting
2. general_strength
3. rugby_union
4. strongman

Authorisation: explicit direct chat instruction from the product owner during this session ("i want to include strongman now", followed by "Full end-to-end sweep now" confirming a complete registry + runtime + CI activation, not a partial/registry-only change).

Rationale: strongman-specific exercise and equipment content had already entered the registry under a `general_strength`/`rugby_union` label, which itself violated the original exclusion ("No registry item may imply support for an excluded activity"). Rather than leave that mislabeled or silently revert it, strongman is formally activated as a genuine fourth locked v1 activity, following the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition.

Public and in-product copy may now say that v1 supports powerlifting, general strength, rugby union, and strongman. The remaining exclusions listed above (bodybuilding, weightlifting, combat sports, running, cycling, swimming, tactical/uniformed-force packs, youth-specific variants, rehabilitation packs, additional team/individual sports) are unchanged and still apply.

## Amendment - Hyrox activated as v1's fifth locked activity

Status: Accepted.

This amendment does not rewrite the "Explicit v1 exclusions" listing above (Hyrox was not itself a named exclusion there); it records a new activity added to the locked set under "additional individual sports."

v1 supported activities are now locked to:

1. powerlifting
2. general_strength
3. rugby_union
4. strongman
5. hyrox

Authorisation: explicit direct chat instruction from the product owner ("we need to expand on the available activities too", followed by "add all" against a candidate list that named Hyrox, then an explicit choice via clarifying question to prove the activation recipe with "a structurally harder case (Hyrox, CrossFit, or wrestling/boxing)" before committing to the full list). A full implementation plan naming Hyrox specifically (fixed 8-station format needing a new programme-template shape, reusing already-registered sled/medicine-ball/carry/conditioning equipment and movement patterns) was presented and approved via Plan Mode before this slice began.

Rationale: this is the first activity added on top of the generalized v1 activity-set foundation (see `shared/v1-boundary/v1ActivityRegistry.mjs`), chosen specifically to prove that foundation handles a genuinely new programme-template shape (a fixed-order station/circuit format, not the periodized block/week/session model every prior activity uses) rather than only a cheap relabelling of existing content. It follows the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition.

Public and in-product copy may now say that v1 supports powerlifting, general strength, rugby union, strongman, and Hyrox. The remaining exclusions listed above (bodybuilding, weightlifting, combat sports, running, cycling, swimming, tactical/uniformed-force packs, youth-specific variants, rehabilitation packs, additional team/individual sports beyond those now locked) are unchanged and still apply.

## Amendment - CrossFit activated as v1's sixth locked activity

Status: Accepted.

This amendment does not rewrite the "Explicit v1 exclusions" listing above (CrossFit was not itself a named exclusion there); it records a new activity added to the locked set under "additional individual sports," and it is the first activation to also build real completion/scoring semantics for grouped work items rather than only registry/template content.

v1 supported activities are now locked to:

1. powerlifting
2. general_strength
3. rugby_union
4. strongman
5. hyrox
6. crossfit

Authorisation: explicit direct chat instruction from the product owner ("we need to allow complexes. barbell complexes, crossfit workouts etc."), followed by an explicit choice via clarifying question for the full-scope option ("Full CrossFit activity with AMRAP/EMOM/for-time scoring" over a complexes-only or scoring-deferred cut), and a second explicit choice to build the activity unlock and the new completion model in one slice rather than sequencing them ("Everything in one slice") after being shown that Hyrox's own activation had promised but never built the equivalent new programme-template shape. A full implementation plan naming this scope specifically was presented and approved via Plan Mode before this slice began.

Rationale: this is the first activity addition to also close the gap Hyrox's own amendment left open - a genuinely new completion model (grouped "complex"/AMRAP/EMOM/for-time work items, sharing one weight or one clock across several exercises) rather than only a periodized block/week/session template dressed in new registry content. It follows the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition, and additionally extends the existing work-item grouping mechanism (`group_id`/`group_type`) with real execution semantics instead of introducing a parallel one.

Public and in-product copy may now say that v1 supports powerlifting, general strength, rugby union, strongman, Hyrox, and CrossFit. The remaining exclusions listed above (bodybuilding, weightlifting, combat sports, running, cycling, swimming, tactical/uniformed-force packs, youth-specific variants, rehabilitation packs, additional team/individual sports beyond those now locked) are unchanged and still apply.

## Amendment - 23 further sports activated as v1's seventh through twenty-ninth locked activities

Status: Accepted.

This amendment does not rewrite the "Explicit v1 exclusions" listing above (none of the 23 activities below were themselves named exclusions there; they fall under "additional team sports" and "additional individual sports," the same buckets Hyrox and CrossFit used). Unlike every prior amendment, this one activates 23 activities in a single slice rather than one activity per slice, per explicit product-owner instruction covered under Authorisation below.

v1 supported activities are now locked to:

1. powerlifting
2. general_strength
3. rugby_union
4. strongman
5. hyrox
6. crossfit
7. football_soccer
8. netball
9. basketball
10. rugby_sevens
11. field_hockey
12. ice_hockey
13. volleyball
14. cricket
15. american_football
16. athletics
17. swimming
18. olympic_weightlifting
19. cycling
20. rowing
21. kayaking
22. boxing
23. wrestling
24. judo
25. brazilian_jiu_jitsu
26. muay_thai
27. mma
28. tennis
29. triathlon

(Note: PR #1149 (rugby_league) and PR #1150 (street_lifting) were still open, unmerged slices at the time this amendment was written, activated independently on their own branches. Once merged, the final locked set is the union of this list with those two.)

Authorisation: explicit direct chat instruction from the product owner. After the rugby_league and street_lifting activations, the product owner refined the sport catalogue in chat (removing golf/climbing/skiing, splitting "combat sports" into individual disciplines, adding street lifting/kayaking/rugby 7s as candidates), then said "next activity" (continuing the standing "work through in order" instruction), then explicitly redirected mid-plan to "do all sports at onece" [sic]. Asked to clarify scope and delivery, the product owner chose "All remaining sports, one PR" (every sport left in the tiered catalogue, bundled into a single branch/PR rather than one PR per sport) and "Yes, decide and proceed" (naming, pool-scope, and template-content judgment calls made without individual check-ins, the same way street_lifting's naming and pool-size questions were resolved). A full implementation plan naming this batched scope was presented and approved via Plan Mode before this slice began.

Rationale: every one of these 23 activities reuses rugby_union's entire existing template shape and 237-exercise generic strength-and-conditioning pool wholesale, exactly as rugby_league did - the registry has no sport-specific participation equipment for any of them (no football boots, pool lane ropes, boxing gloves, bike, hockey stick), so nothing new is required in the exercise or equipment registries. This differs from strongman/Hyrox/CrossFit/street_lifting, which each needed curated pools because those sports' own competition movements required new registry content. `football_soccer` (not bare `football`) is used because the permanently-frozen v0-era engine boundary's own negative-test fixtures already anticipate exactly that id as their canonical "real sport, not yet supported" rejection example; none of those v0-layer files are touched by this v1-layer slice. It follows the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition. Real per-sport positions and position-aware substitution narrowing (mirroring the rugby_union work in PR #1148) are deliberately deferred to future follow-up slices for each activity, matching how rugby_union itself only received that treatment separately from its own initial activation.

Public and in-product copy may now say that v1 supports powerlifting, general strength, rugby union, strongman, Hyrox, CrossFit, football, netball, basketball, rugby sevens, field hockey, ice hockey, volleyball, cricket, American football, athletics, swimming, Olympic weightlifting, cycling, rowing, kayaking, boxing, wrestling, judo, Brazilian jiu-jitsu, Muay Thai, MMA, tennis, and triathlon. The remaining exclusions listed above (bodybuilding, tactical/uniformed-force packs, youth-specific variants, rehabilitation packs) are unchanged and still apply.

## Amendment - Rugby league activated as v1's thirtieth locked activity

Status: Accepted.

This amendment does not rewrite the "Explicit v1 exclusions" listing above (rugby league was not itself a named exclusion there; it falls under "additional team sports"); it records a new activity added to the locked set, reusing rugby_union's existing periodized block/week/session template shape with no new completion model required.

v1 supported activities are now locked to the 29 listed in the prior amendment, plus:

30. rugby_league

(Note: this activation was originally authorised and implemented against a 6-activity base as v1's seventh locked activity - see PR #1149's original commit history for the full authorisation record and research. The 23-further-sports batch amendment above merged first, so this slice was re-applied against that new 29-activity base rather than rebased, landing rugby_league in position 30 instead of 7. No scope, rationale, or content decision changed - only its numeric position and the mechanical counts that depend on it.)

Authorisation: explicit direct chat instruction from the product owner, following a tiered candidate list presented in chat (rugby league, football, netball, basketball as Tier 1 - team sports with genuine positional training-demand splits) and the explicit choice "work through in order," selecting rugby league first as the smallest step (same athlete population already served by rugby_union, different positional structure). A full implementation plan naming this scope specifically was presented and approved via Plan Mode before this slice began.

Rationale: this is the first activity addition since the generalized v1 activity-set foundation that reuses an existing activity's template shape and exercise pool wholesale rather than requiring new template/completion-model work (unlike Hyrox's fixed-station format or CrossFit's grouped-workout scoring) - the exercise registry is generic strength & conditioning content with no rugby_union-specific sport-skill exercises, so the same 237-exercise applicability set, movement-pattern allowlist, and multi-activity substitution edges extend cleanly. It follows the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition. Real rugby_league positions and position-aware substitution narrowing (mirroring the rugby_union work in PR #1148) are deliberately deferred to a follow-up slice, matching how rugby_union itself only received that treatment separately from its own initial activation.

Public and in-product copy may now say that v1 additionally supports rugby league. The remaining exclusions listed above are unchanged and still apply.

## Amendment - Street lifting activated as v1's thirty-first locked activity

Status: Accepted.

This amendment does not rewrite the "Explicit v1 exclusions" listing above (street lifting was not itself a named exclusion there; it falls under "additional individual sports" - it is a distinct sport from the excluded "weightlifting," which refers to Olympic weightlifting's snatch/clean & jerk and shares no lifts or equipment with it).

v1 supported activities are now locked to the 30 listed in the prior amendment, plus:

31. street_lifting

(Note: this activation was originally authorised and implemented against a 6-activity base as v1's seventh locked activity - see PR #1150's original commit history for the full authorisation record and research. The 23-further-sports batch and rugby_league amendments above merged first, so this slice was re-applied against that new 30-activity base rather than rebased, landing street_lifting in position 31 instead of 7. No scope, rationale, or content decision changed - only its numeric position and the mechanical counts that depend on it.)

Authorisation: explicit direct chat instruction from the product owner, following a refined sport catalogue presented in chat (removing golf/climbing/skiing, splitting "combat sports" into individual disciplines, and adding street lifting/kayaking/rugby 7s as candidates) and the explicit choice "street lifting first," selecting it as the cheapest remaining step - its three competition lifts already exist as registry exercises (`back_squat`, `pull_up`, `dip`), needing at most one new exercise content addition. A full implementation plan naming this scope specifically was presented and approved via Plan Mode before this slice began.

Rationale: like strongman/Hyrox/CrossFit (and unlike rugby_union/rugby_league, which reuse the entire exercise pool), street lifting uses a small curated exercise set (25 exercises) rather than the full registry - its three competition lifts (back squat, weighted pull-up, weighted dip) and their accessory work were already present as generic strength content, needing only one new exercise (`air_squat`, required so the low-equipment template's `goblet_squat`→`air_squat` substitution edge keeps its street_lifting applicability once the real substitution materializer regenerates from scratch). It follows the same registry plan, substitution coverage plan, template plan, copy/legal review, and CI proof this record already required for any post-v1 activity addition.

Public and in-product copy may now say that v1 supports powerlifting, general strength, rugby union, strongman, Hyrox, CrossFit, football, netball, basketball, rugby sevens, field hockey, ice hockey, volleyball, cricket, American football, athletics, swimming, Olympic weightlifting, cycling, rowing, kayaking, boxing, wrestling, judo, Brazilian jiu-jitsu, Muay Thai, MMA, tennis, triathlon, rugby league, and street lifting. The remaining exclusions listed above are unchanged and still apply.

## Amendment - Grip sport activated as v1's thirty-second locked activity
Status: Accepted.
v1 supported activities are now locked to the 31 listed in the prior amendment, plus:
32. grip_sport
Authorisation: explicit direct chat instruction from the product owner ("do all", 2026-10-08) on a list of next steps that named this one specifically - "Grip sport isn't a sport in the app ... the grip equipment is only reachable through strongman, the grappling sports and general strength" - following the addition of the full grip-sport equipment set and its lifts (PR #1243).
Rationale: grip sport is a distinct strength sport (grippers, pinch, thick-handle, rolling-handle and lever events), contested in its own federations, with no lifts in common with Olympic weightlifting. Its equipment and lifts were already in the registry (#1243); activating it needed only applicability rows (56 curated exercises), a programme (PROGRAM_GRIP_SPORT_V1 with beginner and pro variants), REG-FULL-07 templates (novice, intermediate, low-equipment), and the app's sport lists. It follows the same registry plan, substitution coverage plan, template plan, copy/legal review and CI proof this record requires for any post-v1 activity addition.
Public and in-product copy may now also say that v1 supports grip sport. The remaining exclusions listed above are unchanged and still apply.

## Amendment - Hyrox and CrossFit removed from v1's locked activities
Status: Accepted.
v1 supported activities are now locked to the 32 listed in the prior amendments, less `hyrox` and `crossfit`: 30 activities.
Authorisation: explicit direct chat instruction from the product owner ("remove hyrox from the app entirely" and "also remove crossfit but keep the exercises", 2026-12-22), because both names are registered trade marks.
Scope: both sports, their divisions and race weights, event types, engine programmes, REG-FULL-07 templates and Kolosseum programmes (three each) are removed. Every exercise stays: the twenty that only these sports used (such as wall ball, thruster, burpee, ski ergometer and double-under) now belong to `general_strength`. AMRAP, EMOM and for-time groups stay in the programme builder for every sport. A programme already published for either sport stays hidden.
Public and in-product copy must no longer say that v1 supports Hyrox or CrossFit. Earlier amendments are kept as history.
