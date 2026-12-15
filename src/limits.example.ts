// The site's limits. Copy this file to limits.ts, which stays out of git, and set your own.
// These fit the Workers Free plan with some room left.

// The higher limits apply until this day (UTC), the lower ones after. Empty for only the lower ones.
export const HIGH_UNTIL = "";

export const HIGH = {
	// rows written a day
	writes: 90_000,
	// bytes a database may grow to before new games are turned down and old ones cleared
	bytes: 450_000_000,
	// rooms a day the site opens. A room runs while its game streams, up to about 10 minutes
	rooms: 100,
};

export const LOW = { writes: 90_000, bytes: 450_000_000, rooms: 100 };
