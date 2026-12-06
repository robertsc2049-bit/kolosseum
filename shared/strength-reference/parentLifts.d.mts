export declare const PARENT_LIFT: Readonly<Record<string, string>>;
export declare const OVER_MAX_LIFTS: ReadonlySet<string>;
export declare const OVER_MAX_PERCENT: number;
export declare function liftAndParents(exerciseId: string): string[];
export declare function maxPercentFor(exerciseId: string): number;
