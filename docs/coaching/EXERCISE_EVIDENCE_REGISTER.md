# Exercise evidence register: main lifts

Status: first pass, 2026-12-16. Covers the main lifts: the compound squats, hinges, presses, pulls, jumps, throws and weightlifting movements that `registries/program/program.registry.json` names, across all 32 sports and all three levels (88 distinct lifts, 1,513 plan entries). Accessory and isolation work comes in a later pass.

## Rule

Every exercise the app prescribes must be defensible with published evidence. Each choice below has an evidence grade:

| Grade | Meaning |
|---|---|
| A | Meta-analysis or systematic review of training studies |
| B | Randomised or controlled training study |
| C | Biomechanics or muscle-activation (EMG) study: shows what the lift loads, not that training it improves performance |
| D | Position stand or expert review |
| P | Coaching practice only: no study found |

A choice graded P must be changed to a supported alternative, or explicitly marked as the coach's call.

**How sources were checked.** Every source below was found through a live search and checked against its PubMed record, publisher page or institutional repository (title, authors, journal, year and abstract findings). Full texts were not read in this pass. Where a figure came only from a secondary summary, it is not quoted.

## Programme-level evidence (applies to every sport)

- **Strength training reduces sports injuries.** Lauersen, Bertelsen and Andersen 2014, *Br J Sports Med* 48:871-877, meta-analysis of RCTs: strength training reduced sports injuries to under a third and nearly halved overuse injuries, while stretching did not prevent injuries. Grade A. [PubMed 24100287](https://pubmed.ncbi.nlm.nih.gov/24100287/)
- **Weaker athletes build strength before power work; stronger athletes add power work while keeping strength.** Suchomel, Nimphius, Bellon and Stone 2018, *Sports Med* 48:765-785. Grade D. This is the basis for giving beginners strength lifts and low-intensity jumps, and keeping high-intensity plyometrics and full weightlifting movements for amateurs and pros. [PubMed 29372481](https://pubmed.ncbi.nlm.nih.gov/29372481/)
- **Progressive resistance training for healthy adults.** ACSM position stand, *Med Sci Sports Exerc* 2009 41:687-708. Grade D. [PubMed 19204579](https://pubmed.ncbi.nlm.nih.gov/19204579/) ACSM has since published an update. Its overview reports that machines versus free weights did not consistently change outcomes for the average healthy adult. That supports machine options such as the leg press for general strength. The update's full text has not been checked yet.

## Lift-by-lift

### Hinge

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Trap bar deadlift | 27 sports, all levels: the default hinge outside powerlifting | Swinton et al. 2011, *J Strength Cond Res*: trained lifters lifted more with the hexagonal bar than the straight bar. The joint loading shifted from hip and spine towards the knee. [PubMed 21659894](https://pubmed.ncbi.nlm.nih.gov/21659894/). Gundersen et al. 2025, women at 3RM: higher bar velocity on the hex bar. [PubMed 39705135](https://pubmed.ncbi.nlm.nih.gov/39705135/) | C | Defensible as a general hinge for non-lifters. No training study shows it transfers better to sport than the straight bar. |
| Deadlift (straight bar) | Powerlifting, strongman | It is the competition lift (specificity). | Sport rule | Defensible |
| Romanian deadlift | 13 sports, all levels | McAllister et al. 2014, *J Strength Cond Res*: the RDL and glute-ham raise gave the highest hamstring activity of four exercises at 85% 1RM. [Memphis repository](https://digitalcommons.memphis.edu/facpubs/9934) | C | Defensible for hamstring loading. No evidence that it prevents injuries. |
| Single-leg RDL | 21 sports, all levels | Muscle-activation studies only (e.g. *Front Physiol* 2023, flywheel vs dumbbell). An injury-prevention cohort (Otani et al. 2025, *IJSPT*) is unread. | C | Weakest of the hinges. Keep it as an accessory hinge, but don't claim it prevents hamstring injuries. |

### Squat

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Back squat | 10 sports, all levels | Squat strength gains go with faster sprints: Seitz et al. 2014, *Sports Med*, meta-analysis. [PubMed 25059334](https://pubmed.ncbi.nlm.nih.gov/25059334/). The size of that effect is overstated: Kadlec, Sainani and Nimphius 2022, *Sports Med*, re-analysis. [Springer](https://link.springer.com/article/10.1007/s40279-022-01766-0). The back squat is also a competition lift in powerlifting. | A (direction only) | Defensible |
| Front squat | 17 sports, all three levels including beginners | Gullett et al. 2009, *J Strength Cond Res*: overall muscle recruitment was similar to the back squat, with lower knee compressive forces and knee extensor moments. [PubMed 19002072](https://pubmed.ncbi.nlm.nih.gov/19002072/). Yavuz et al. 2015: less trunk lean than the back squat. [PubMed 25630691](https://pubmed.ncbi.nlm.nih.gov/25630691/) | C | **Defensible for beginners.** No study shows it is harder or worse for beginners. The proposal to swap it for a goblet squat (2026-12-15) is withdrawn. |
| Goblet squat | 11 sports, mostly beginners | No study compares it with the back or front squat. The only study found compared it with the landmine squat: Collins et al. 2021. [PubMed 34341315](https://pubmed.ncbi.nlm.nih.gov/34341315/) | P | Coaching practice only. See the open decisions below. |
| Leg press | Beginner powerlifting only (since #1468) | The ACSM update (machines vs free weights) supports it for general strength, not for practising the competition squat. | D (general) / P (as squat practice) | See the open decisions below. |
| Paused back squat, pin squat | Amateur and pro powerlifting | Specificity: the competition squat. No training studies found for paused or pin variants. | P | Coach's call, amateur and pro only. |

### Single-leg squat

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Bulgarian split squat, split squat | 19 and 15 sports, all levels | Speirs et al. 2016, *J Strength Cond Res*: 5 weeks of the rear-foot-elevated split squat or the back squat gave similar strength, sprint and agility gains in academy rugby players. [qxmd](https://read.qxmd.com/read/26200193/unilateral-vs-bilateral-squat-training-for-strength-sprints-and-agility-in-academy-rugby-players). Meta-analyses: unilateral training favours unilateral tests and bilateral training favours bilateral tests, with similar general gains. [PubMed 37123275](https://pubmed.ncbi.nlm.nih.gov/37123275/), [PMC9331349](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9331349/), Moran et al. 2020 [Essex](https://repository.essex.ac.uk/28956/1/Moran_et_al_2020_Sports_Med_bilateral_vs_unilateral.pdf) | A / B | Defensible |
| Lateral lunge, step-up, other lunges | Several sports | Covered by the same unilateral-versus-bilateral meta-analyses as a class. No lift-specific studies found. | A (class) | Defensible as single-leg work |

### Hip extension

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Barbell hip thrust | 6 sports, all levels | Contreras et al. 2017, *J Strength Cond Res*, RCT in adolescent males: hip thrusts possibly better for 10 m and 20 m sprints, front squats possibly better for vertical jump. [PubMed 27253835](https://pubmed.ncbi.nlm.nih.gov/27253835/). Female soccer players 2019, 7 weeks: hip thrusts gave larger sprint gains than back squats. [PubMed 30987169](https://pubmed.ncbi.nlm.nih.gov/30987169/) | B (small samples, adolescents) | Defensible for sprinting sports, alongside a squat rather than instead of one |

### Presses

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Bench press | 11 sports, all levels | Competition lift (powerlifting). For other sports, the push-up studies below show it is interchangeable with a loaded push-up. | Sport rule / B | Defensible |
| Push-up, dumbbell bench press | Beginners in several sports | Calatayud et al. 2015, *J Strength Cond Res*: bench press and band-loaded push-up at matched muscle activity gave similar strength gains. [PubMed 24983847](https://pubmed.ncbi.nlm.nih.gov/24983847/). Kikuchi and Nakazato 2017: low-load push-up and bench press gave similar size and strength gains. [PubMed 29541130](https://pubmed.ncbi.nlm.nih.gov/29541130/). The dumbbell bench press has no head-to-head study. | B (push-up) / P (dumbbell bench) | Push-up defensible. Dumbbell bench press is practice only. |
| Paused bench, Spoto press, close-grip bench | Amateur and pro powerlifting. Beginners get the plain bench press as the coach's call (open decision 1) | The IPF competition bench requires a pause on the chest, so the paused bench is specificity-justified at every level. No training studies found for the Spoto or close-grip variants. | Sport rule (paused) / P (Spoto, close-grip) | See the open decisions below. |
| Overhead press, dumbbell overhead press | 4 and 3 sports | No studies found in this pass. | Unverified | Next pass |

### Pulls

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Pull-up, chin-up | 14 and 20 sports, amateur and pro | Muscle-activation studies only: chin-ups vs lat pulldown [PubMed 24245055](https://pubmed.ncbi.nlm.nih.gov/24245055/), pull-up grips [PubMed 28011412](https://pubmed.ncbi.nlm.nih.gov/28011412/) | C | Defensible as a vertical pull |
| Band-assisted pull-up | 28 sports, beginners | No study found on band assistance as a progression. | P | Coach's call. A lat pulldown has the same muscle-activation support (C). |
| Rows (chest-supported, single-arm dumbbell, barbell, Pendlay) | 13 to 15 sports each | Not researched in this pass. | Unverified | Next pass |

### Jumps and plyometrics

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Countermovement jump, broad jump to stick, squat jump | Beginners and amateurs | Plyometric training improves jump height: Markovic 2007, *Br J Sports Med*, meta-analysis [PubMed 17347316](https://pubmed.ncbi.nlm.nih.gov/17347316/). de Villarreal et al. 2009, 56 studies [PubMed 19197203](https://pubmed.ncbi.nlm.nih.gov/19197203/) | A | Defensible |
| Depth jump, hurdle hop, repeated broad jump, lateral bound | Pros (some amateurs) | Same meta-analyses for effectiveness. Keeping them for advanced athletes follows Suchomel 2018 (strength before power). The often-quoted "squat 1.5 × bodyweight first" rule has no evidence behind it and is not used as a gate. | A (effect) / D (level gating) | Defensible |

### Weightlifting movements

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Snatch, clean and jerk, clean | Weightlifting amateur and pro, CrossFit pro | Competition lifts (weightlifting). For other athletes: NSCA position statement on weightlifting for sports performance, Comfort et al. 2023, *J Strength Cond Res* 37:1163-1190 [Salford repository](https://salford-repository.worktribe.com/output/1561617). Morris et al. 2022, *Sports Med*, meta-analysis: large effect on countermovement jump versus other training [Springer](https://link.springer.com/article/10.1007/s40279-021-01627-2) | Sport rule / A / D | Defensible |
| Hang power snatch, hang power clean (beginner weightlifting) | Weightlifting beginners | Suchomel, Comfort and Stone 2015, *Sports Med*: derivatives as the teaching progression for the full lifts [doi](https://www.doi.org/10.1007/S40279-015-0314-Y). NSCA position statement 2023. | D | Defensible |

### Strongman, HYROX and grip events

Atlas stones, log and axle press, yoke, farmer's carry, sled push and drag, wall balls, rowing and ski ergometer, sandbag lunges and grip implements are the competition events themselves. They are defended by specificity to the sport's rules, which must be checked against the current rulebooks. No lift-level studies were searched in this pass.

## Open decisions

1. **Decided 2026-12-16: the beginner powerlifting plans from #1468 stay, as the coach's call.** They replaced the paused bench, paused squat, Spoto press, close-grip bench and front squat with the bench press, leg press, goblet squat and dumbbell bench press. These swaps rest on coaching practice (P), not studies:
   - the paused bench is the competition bench (IPF rules require a pause), so it is specificity-justified even for beginners;
   - the front squat has better support (C) than the goblet squat (P);
   - the leg press is supported for general strength, not as practice for the competition squat.

   A coach who wants a beginner to practise the paused competition bench or the front squat can swap them in.
2. **Goblet squats for beginners (11 sports).** Practice only. Keep them as the coach's call, or move beginners to the front squat (C).
3. **Band-assisted pull-ups for beginners (28 sports).** Practice only. Keep them, or use the lat pulldown (C).
4. **Unverified in this pass:** rows, overhead presses, medicine-ball throws, and the full texts of every source above.
