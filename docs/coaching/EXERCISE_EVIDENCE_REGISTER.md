# Exercise evidence register

Status:
- First pass, 2026-12-16: the main lifts. These are the compound squats, hinges, presses, pulls, jumps, throws and weightlifting movements that `registries/program/program.registry.json` names, across all 32 sports and all three levels (88 distinct lifts, 1,513 plan entries).
- Second pass, 2026-12-17: the accessory and support work (injury-risk work, trunk, rows, overhead presses, sprints and decelerations, throws, carries, isolation work). The programmes prescribe 161 distinct exercises in total.
- Decisions 5 and 6, 2026-12-18: beginners now get a low-volume Nordic curl instead of the band leg curl; football now gets the Copenhagen plank instead of cable hip adduction. The programmes prescribe 160 distinct exercises.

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
- **Progressive resistance training for healthy adults.** ACSM position stand, *Med Sci Sports Exerc* 2009 41:687-708. Grade D. [PubMed 19204579](https://pubmed.ncbi.nlm.nih.gov/19204579/) It is replaced by the 2026 position stand (next item).
- **Resistance training prescription for healthy adults.** Currier et al. 2026, ACSM position stand, *Med Sci Sports Exerc* 58:851-872. It is an umbrella review of 137 systematic reviews. Strength improved with heavier loads (80% of 1RM or more), full range of motion, 2-3 sets, lifts done early in the session and 2 or more sessions a week. Muscle size improved with 10 or more sets per muscle a week. Equipment type, exercise complexity and periodisation did not consistently change outcomes. Grade A/D. [PubMed 41843416](https://pubmed.ncbi.nlm.nih.gov/41843416/). This supports machine and cable options (leg press, lat pulldown, cable rows) for general strength, and single-joint work for muscle size. Only the abstract has been checked.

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
| Leg press | Beginner powerlifting only (since #1468) | ACSM 2026 position stand: equipment type did not consistently change outcomes, so it supports the leg press for general strength. It does not support it as practice for the competition squat. | A/D (general) / P (as squat practice) | See the open decisions below. |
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
| Overhead press, dumbbell overhead press | 4 and 3 sports | Searched in the second pass: no training study found that tests transfer to sport for these presses. The strongman log and axle press are competition events, and the overhead press trains the same pattern. Elsewhere it is supported only as general strength (ACSM 2026). | Sport rule (strongman) / A/D (general) | Defensible as general upper-body strength. Don't claim it transfers to sport. |

### Pulls

| Lift | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Pull-up, chin-up | 14 and 20 sports, amateur and pro | Muscle-activation studies only: chin-ups vs lat pulldown [PubMed 24245055](https://pubmed.ncbi.nlm.nih.gov/24245055/), pull-up grips [PubMed 28011412](https://pubmed.ncbi.nlm.nih.gov/28011412/) | C | Defensible as a vertical pull |
| Band-assisted pull-up | 28 sports, beginners | No study found on band assistance as a progression. | P | Coach's call. A lat pulldown has muscle-activation support (C), and the ACSM 2026 position stand supports machines (A/D). |
| Rows (chest-supported, single-arm dumbbell, barbell, Pendlay, seated cable, inverted) | 1 to 16 sports each | Fenwick, Brown and McGill 2009, *J Strength Cond Res*: the inverted row gave the highest lat and upper-back activity with the lowest spine load. The standing bent-over row gave the largest spine load. The one-arm cable row loaded the trunk in rotation. [PubMed 19197209](https://pubmed.ncbi.nlm.nih.gov/19197209/). No training study compares rows for sport transfer. | C | Defensible as a horizontal pull. The chest-supported and single-arm rows keep spine load down, which suits beginners. The barbell and Pendlay rows carry the highest spine load, so they stay with amateurs and pros. |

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

Atlas stones, log and axle press, yoke, farmer's carry, sled push and drag, wall balls, rowing and ski ergometer, sandbag lunges and grip implements are the competition events themselves. They are defended by specificity to the sport's rules, which must be checked against the current rulebooks. No lift-level studies were searched in this pass. Hindle et al. 2019, *Sports Med Open*, systematic review of strongman exercise biomechanics, found no basic biomechanical data for the yoke walk, atlas stone or log lift, and called for research into what these exercises train. [PubMed 31820223](https://pubmed.ncbi.nlm.nih.gov/31820223/) (C/D). The CrossFit and HYROX movements (burpees, wall balls, double-unders, toes-to-bar, handstand push-ups, muscle-ups, rope climbs, thrusters, kettlebell swings, ergometers) are defended in the same way, by specificity to the sport.

## Second pass: accessory and support work (2026-12-17)

Sources were found by live PubMed searches and checked against their PubMed records (title, authors, journal, year and abstract). Only abstracts were read. One search result, a 2025 meta-analysis on the Copenhagen adduction exercise (PubMed 40827942), is marked **retracted** on PubMed and is not used.

**Wording rule for this section.** Where the evidence is about injuries, the register records it so coaches know why an exercise is there. The app must not tell athletes that an exercise prevents injuries or concussion (see "No advice in the app").

### Injury-risk work

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Nordic curl | 12 sports, all three levels (rugby codes, football, netball, hockey, cricket, American football, athletics, BJJ, MMA). Beginners do 2 sets of 3; amateurs 3 sets of 4 or 5; pros 3 to 4 sets of 4 or 5 | van Dyk, Behan and Whiteley 2019, *Br J Sports Med*, meta-analysis of 15 studies and 8,459 athletes: programmes that included the Nordic had about half the hamstring injuries of those that didn't (risk ratio 0.49; 0.52 pooling the 8 RCTs). [PubMed 30808663](https://pubmed.ncbi.nlm.nih.gov/30808663/). Cuthbert et al. 2020, *Sports Med*, meta-analysis: low-volume Nordic programmes gave the same eccentric strength and fascicle-length gains as high-volume ones. [PubMed 31502142](https://pubmed.ncbi.nlm.nih.gov/31502142/). Petersen et al. 2011, *Am J Sports Med*, cluster-RCT, 942 male professional and amateur football players: a 10-week progressive Nordic programme then a weekly in-season dose gave fewer acute hamstring injuries (3.8 against 13.1 per 100 player seasons; rate ratio 0.29). [PubMed 21825112](https://pubmed.ncbi.nlm.nih.gov/21825112/) | A | **Defensible at every level. This is the best-supported accessory in the register.** Keep doses low (Cuthbert 2020). The beginner dose (2 sets of 3) is the coaching choice of a low starting volume, not a dose taken from a trial (the abstracts don't give the starting dose). |
| Band leg curl | No longer prescribed (decision 5). Still offered as a swap for the Nordic. | No study found. | P | A coach can swap it in for an athlete who can't yet control a Nordic. |
| Copenhagen plank | 6 sports: football (all three levels, outfield and goalkeepers), netball, volleyball, cricket, athletics, triathlon | Harøy et al. 2019, *Br J Sports Med*, cluster-RCT, 652 male semi-professional football players: an adductor programme built on the Copenhagen adduction exercise cut groin problems from 21.3% to 13.5% of players in an average week (odds ratio 0.59). [PubMed 29891614](https://pubmed.ncbi.nlm.nih.gov/29891614/) | B (in male football) | Defensible. Football now gets it (decision 6), the sport the trial was in. For the other 5 sports it is adductor strength work; the injury result is from football only. The trial used one exercise in three progression levels, 3 times a week in preseason and once a week in season; the app prescribes timed holds once a week, and the exercise's instructions progress from the short lever (knee on the bench) to the long lever (ankle). The trial's exact doses weren't checked (full text not read). |
| Cable hip adduction, machine hip adduction | 12 sports and 1 sport: rugby codes, hockey, volleyball, cricket, American football, judo, BJJ, Muay Thai, tennis (football moved to the Copenhagen plank) | No randomised injury trial found for these. Adduction strength is the risk factor that Harøy 2019 targeted. Tyler et al. 2002, *Am J Sports Med*, uncontrolled before-and-after study in one NHL team: after 6 weeks of adductor strengthening for players with weak adductors, adductor strains fell from 11 to 3 over two seasons each. [PubMed 12239001](https://pubmed.ncbi.nlm.nih.gov/12239001/). Supported as general strength by ACSM 2026. | A/D (general) / observational (ice hockey) / P (injury, other sports) | Defensible as general adductor strength. Kept for the rugby codes and hockey as the coach's call (decision 6): the football trial doesn't extend to them, and cable adduction is easier to load progressively. |
| Cable external rotation | 12 sports: football, netball, hockey, volleyball, cricket, swimming, kayaking, boxing, MMA, tennis, triathlon | Andersson et al. 2017, *Br J Sports Med*, cluster-RCT, 660 elite handball players: a shoulder programme (internal rotation range, external rotation strength, shoulder-blade strength) gave a 28% lower risk of shoulder problems (odds ratio 0.72). [PubMed 27313171](https://pubmed.ncbi.nlm.nih.gov/27313171/). Cools et al. 2015, review: external rotation strength is a risk factor in overhead athletes. [PubMed 26537804](https://pubmed.ncbi.nlm.nih.gov/26537804/) | B (programme, throwing athletes) / D | Defensible for overhead and throwing sports (volleyball, tennis, cricket, netball, swimming). For football it is general shoulder strength only. |
| Face pull | 13 sports | No study found. Fits the shoulder-blade strength part of the Andersson 2017 programme as a class only. | P | Coach's call. |
| Neck isometrics (self-resisted; extension, flexion and side-bending holds) | 11 sports: rugby union, league and sevens, American football, ice hockey, boxing, Muay Thai, MMA, wrestling, judo, BJJ | Attwood et al. 2022, *Sports Health*, pilot RCT in U18 rugby players: 8 weeks of self-resisted neck training increased total neck strength (effect size 1.2). [PubMed 34558993](https://pubmed.ncbi.nlm.nih.gov/34558993/). Alvacite Cardenas et al. 2025, *J Bodyw Mov Ther*, systematic review: two studies in male rugby showed 45% fewer concussions (risk ratio 0.55); no evidence for football or female rugby. [PubMed 41316595](https://pubmed.ncbi.nlm.nih.gov/41316595/). Collins et al. 2014, *J Prim Prev*, cohort of 6,704 high-school athletes: each extra pound of neck strength went with 5% lower odds of concussion. [PubMed 24930131](https://pubmed.ncbi.nlm.nih.gov/24930131/). Eliason et al. 2023, *Br J Sports Med*, meta-analysis: more research on neck strength is needed. [PubMed 37316182](https://pubmed.ncbi.nlm.nih.gov/37316182/) | B (strength gain) / A (narrow: male rugby, 2 studies) / observational | Defensible as neck strengthening in collision and combat sports. The concussion evidence is thin and only in male rugby. Never present it as concussion protection, and it never overrides a head-injury stand-down. |
| Single-leg calf raise, seated calf raise | 17 and 4 sports | No training study found linking calf raises to sprint performance or to fewer injuries. Supported as general strength and muscle size by ACSM 2026. | A/D (general) / P (sport or injury) | Defensible as general lower-leg strength. Make no sport or injury claim. |
| Band tibialis raise | 1 sport | No study found. | P | Coach's call. |

### Trunk

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Side plank, Pallof press (standing and half-kneeling), dead bug, front plank, cable woodchop, cable anti-lateral hold, cable crunch, hanging knee raise | Side plank 23 sports, Pallof 21, dead bug 14, the rest 1 to 6 | Rodríguez-Perea et al. 2023, *Biol Sport*, meta-analysis of 21 RCTs: core training improved balance (effect size 1.17), vertical jump (0.69) and horizontal jump (0.84). The gain in throwing or hitting velocity was not significant. [PubMed 37867742](https://pubmed.ncbi.nlm.nih.gov/37867742/). Lin et al. 2024, *Am J Phys Med Rehabil*, meta-analysis of 10 RCTs: core training improved standing throwing velocity (g 0.70) but not step or jump throws. [PubMed 38529609](https://pubmed.ncbi.nlm.nih.gov/38529609/). Reed et al. 2012, *Sports Med*, systematic review: targeted core stability training gives marginal benefits to athletic performance. [PubMed 22784233](https://pubmed.ncbi.nlm.nih.gov/22784233/). Thorborg et al. 2017, *Br J Sports Med*, meta-analysis: the FIFA 11+ warm-up (which includes planks among other exercises) cut football injuries by 39%. That effect belongs to the whole programme, not to planks. [PubMed 28087568](https://pubmed.ncbi.nlm.nih.gov/28087568/) | A (as a class) | Defensible as small doses of trunk work. Benefits are modest, so it should not take time from the main lifts. No study separates one trunk exercise from another. |

### Sprints, sleds and decelerations

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| 10 m and 20 m accelerations, flying 20, three-point and falling starts, sprint to stick, tempo run | 1 to 9 sports | Rumpf et al. 2016, *J Strength Cond Res*, review of 48 studies (1,485 athletes): sprint-specific training had a moderate effect (effect size -1.00) and was the most effective method over the distances studied. Strength and power training also helped. [PubMed 26492101](https://pubmed.ncbi.nlm.nih.gov/26492101/) | A | Defensible |
| Sled push, sled drag, lateral sled drag | 6, 1 and 1 sports, plus HYROX | Alcaraz et al. 2018, *Sports Med*, meta-analysis of 13 studies: resisted sled training improved early acceleration (effect size 0.61), but studies with a control group found it was not better than the same sprinting without a sled. [PubMed 29926369](https://pubmed.ncbi.nlm.nih.gov/29926369/). Sled push and pull are HYROX competition events. | A / sport rule (HYROX) | Defensible, but not better than plain sprints. |
| Lateral deceleration, 10 m deceleration, drop to stick | 8, 2 and 12 sports | Harper et al. 2019, *Sports Med*, meta-analysis of match data: high-intensity decelerations are frequent in elite team sports, so players need to be exposed to them in training. [PubMed 31506901](https://pubmed.ncbi.nlm.nih.gov/31506901/). McBurnie et al. 2022, *Sports Med*, current opinion: train deceleration to handle braking loads. [PubMed 34716561](https://pubmed.ncbi.nlm.nih.gov/34716561/). No training study found that tests deceleration drills on performance or injuries. | D (justified by match demands) | Defensible as preparing for match demands. Make no injury claim. |

### Throws

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Medicine-ball chest pass, rotational throws, backward overhead throw, scoop toss, overhead slam | 9, 6 + 5, 2, 2 and 2 sports | Garcia-Carrillo et al. 2023, *Sports Med Open*, meta-analysis of upper-body plyometric training: it improved medicine-ball throw performance (effect size 0.64) and sport-specific throwing (0.55), with low or very low certainty. [PubMed 37833510](https://pubmed.ncbi.nlm.nih.gov/37833510/) | A (low certainty) | Defensible |

### Carries and holds

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Farmer's carry, front rack carry, dumbbell, trap bar and barbell static holds | 9, 5, 4, 4 and 2 sports | Competition events in strongman and grip sport. Hindle 2019 (above) found little data on what they train. No training study found for other sports. | Sport rule / P (other sports) | Defensible in strongman, grip sport and HYROX. Elsewhere coach's call. |

### Isolation and muscle-size work

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Triceps pressdown and overhead extension, curls (dumbbell, hammer, reverse), lateral raise, cable fly, wrist curls and extensions, back extension, reverse hyper, glute bridge, cable hip abduction and flexion | 1 to 5 sports each | ACSM 2026 position stand (above): muscle size improves with 10 or more sets per muscle a week, and equipment type doesn't consistently matter. | A/D (general) | Defensible for muscle size and general strength. Make no sport-specific claim. |

### Variants and progressions

| Exercise | Where used | Evidence | Grade | Verdict |
|---|---|---|---|---|
| Pin press, floor press, block pull, deficit deadlift, paused deadlift | Powerlifting (and 1 general plan for floor press) | Specificity to the competition lifts. No training studies found for these variants. | P | Coach's call, as with the paused and pin squat in the first pass. |
| Snatch-grip deadlift, snatch pull, push jerk, split jerk, power clean | Weightlifting, CrossFit | Weightlifting derivatives: Suchomel, Comfort and Stone 2015 and the NSCA 2023 position statement (first pass). | D | Defensible |
| Zercher squat | 2 sports | Strongman specificity (lifting and carrying from the crook of the arm). No training study found. | Sport rule / P | Defensible in strongman. Elsewhere coach's call. |
| Box jump, pogo jump, vertical jump to stick, squat jump, burpee broad jump | 1 to 3 sports | Plyometric meta-analyses (first pass). | A | Defensible |
| Reverse, forward and walking lunge, box step-up | 1 to 6 sports | Unilateral training meta-analyses (first pass). | A (class) | Defensible |
| Archer pull-up, dip, inverted row, pike push-up, air squat, kettlebell deadlift, dumbbell squat, jump rope | 1 sport each (mostly general strength and CrossFit) | Bodyweight and beginner progressions. The inverted row has muscle-activation support (Fenwick 2009, above). The rest have no study found. | C (inverted row) / P | Coach's call |
| Landmine press, half-kneeling dumbbell angled press | 11 and 5 sports | No study found. | P | Coach's call. Open decision 4. |

## Open decisions

1. **Decided 2026-12-16: the beginner powerlifting plans from #1468 stay, as the coach's call.** They replaced the paused bench, paused squat, Spoto press, close-grip bench and front squat with the bench press, leg press, goblet squat and dumbbell bench press. These swaps rest on coaching practice (P), not studies:
   - the paused bench is the competition bench (IPF rules require a pause), so it is specificity-justified even for beginners;
   - the front squat has better support (C) than the goblet squat (P);
   - the leg press is supported for general strength, not as practice for the competition squat.

   A coach who wants a beginner to practise the paused competition bench or the front squat can swap them in.
2. **Goblet squats for beginners (11 sports).** Practice only. Keep them as the coach's call, or move beginners to the front squat (C).
3. **Band-assisted pull-ups for beginners (28 sports).** Practice only. Keep them, or use the lat pulldown (C).
4. **Still unverified after the second pass:** the full texts of every source (only abstracts were checked); the landmine and half-kneeling angled presses; deceleration drills as a trained quality (see the second pass); grip-sport implements beyond specificity.
5. **Decided 2026-12-18: beginners get a low-volume Nordic curl (2 sets of 3, bodyweight) instead of the band leg curl, in all 12 sports.** The Nordic has grade A support and low volumes work (Cuthbert 2020); the band leg curl has none. A coach can still swap the band leg curl in for an athlete who can't yet control the lowering. The exercise list now rates the Nordic as intermediate rather than advanced (beginners are never offered advanced exercises), and its instructions tell the athlete to lower only as far as they can control. When a leg curl stands in for the Nordic (no glute-ham bench, a sore area, or a mid-session swap) it gets its own dose, 12 reps at RPE 7 with the planned number of sets; that dose is coaching practice (P).
6. **Decided 2026-12-18: football gets the Copenhagen plank instead of cable hip adduction, at all three levels and for goalkeepers.** That is the sport the Harøy 2019 trial was in. The rugby codes and hockey keep cable hip adduction as the coach's call: the trial doesn't extend to them, and Tyler 2002 (ice hockey) is uncontrolled. Netball, volleyball, cricket, athletics and triathlon keep the Copenhagen plank as adductor strength work, with no injury claim.
7. **Face pulls (13 sports) and the landmine press (11 sports)** have no study found. Keep them as the coach's call.
