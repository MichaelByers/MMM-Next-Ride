# MMM-Next-Ride
Displays the next three trips for an RTD Denver stop, using RTD's open-data feeds (no API key needed).

## Installing the Module
From your MagicMirror's modules folder:

```bash
git clone https://github.com/MichaelByers/MMM-Next-Ride.git
cd MMM-Next-Ride
npm install
```

## Using the module

Add it to the modules array in `config/config.js`:

```javascript
{
	module: "MMM-Next-Ride",
	position: "top_left",
	header: "RTD Next Ride",
	config: {
		route: 35205,     // RTD stop ID
		branch: "101E",   // RTD route ID
		interval: 300000  // refresh time in milliseconds
	}
}
```

- `route` is the ID of a single platform or bus stop, which also sets the direction. Whole-station IDs (such as 35243 for Sky Ridge) don't work. IDs are listed in `stops.txt` in [RTD's schedule file](https://www.rtd-denver.com/files/gtfs/google_transit.zip).
- `branch` is the `route_id` from `routes.txt` in the same file. The E Line is `101E`.

The Pi's time zone must be set to Denver time for the late/early status to be right.
