/* Magic Mirror Module: MMM-Next-Ride helper
 * Version: 2.0.0
 *
 * Live predictions come from RTD's GTFS-Realtime feed. That feed has no
 * scheduled times, so those come from RTD's static GTFS schedule.
 */

const NodeHelper = require('node_helper');
const axios = require('axios').default;
const readline = require('readline');
const yauzl = require('yauzl');
const { transit_realtime: rt } = require('gtfs-realtime-bindings');

const LIVE_URL = 'https://open-data.rtd-denver.com/files/gtfs-rt/rtd/TripUpdate.pb';
const SCHEDULE_URL = 'https://www.rtd-denver.com/files/gtfs/google_transit.zip';

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const SCHEDULE_MAX_AGE = 24 * HOUR;
const SCHEDULE_RETRY = HOUR;

const CANCELED = rt.TripDescriptor.ScheduleRelationship.CANCELED;
const SKIPPED = rt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;

// Split one CSV line, allowing for quoted fields
function splitCsv(line) {
    if (!line.includes('"')) {
        return line.split(',');
    }
    const fields = [];
    let field = '';
    let quoted = false;
    for (const c of line) {
        if (c === '"') {
            quoted = !quoted;
        } else if (c === ',' && !quoted) {
            fields.push(field);
            field = '';
        } else {
            field += c;
        }
    }
    fields.push(field);
    return fields;
}

// Stream a CSV file, passing each row containing `text` to onRow
async function readCsv(stream, text, onRow) {
    let header = null;
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!header) {
            header = splitCsv(line.replace(/^\uFEFF/, ''));
        } else if (line.includes(text)) {
            const fields = splitCsv(line);
            onRow(Object.fromEntries(header.map((name, i) => [name, fields[i]])));
        }
    }
}

// Pull the stop name and its scheduled arrivals (trip id -> HH:MM:SS) from the schedule zip
function parseSchedule(buffer, stopId) {
    return new Promise((resolve, reject) => {
        const schedule = { name: null, arrivals: new Map() };
        yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
            if (err) {
                return reject(err);
            }
            zip.on('error', reject);
            zip.on('end', () => resolve(schedule));
            zip.on('entry', (entry) => {
                let onRow;
                if (entry.fileName === 'stops.txt') {
                    onRow = (row) => {
                        if (row.stop_id === stopId) {
                            schedule.name = row.stop_name;
                        }
                    };
                } else if (entry.fileName === 'stop_times.txt') {
                    onRow = (row) => {
                        if (row.stop_id === stopId) {
                            schedule.arrivals.set(row.trip_id, row.arrival_time || row.departure_time);
                        }
                    };
                } else {
                    return zip.readEntry();
                }
                zip.openReadStream(entry, (streamErr, stream) => {
                    if (streamErr) {
                        return reject(streamErr);
                    }
                    stream.on('error', reject);
                    readCsv(stream, stopId, onRow).then(() => zip.readEntry(), reject);
                });
            });
            zip.readEntry();
        });
    });
}

// Turn a schedule time into a timestamp, on whichever service day lands closest to `near`.
// GTFS times count from noon minus 12 hours and can go past 24:00:00.
function scheduledTime(hms, near) {
    if (!hms) {
        return null;
    }
    const [h, m, s] = hms.split(':').map(Number);
    const offset = ((h - 12) * 3600 + m * 60 + s) * 1000;
    const day = new Date(near);
    return [-1, 0, 1]
        .map((d) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + d, 12).getTime() + offset)
        .reduce((best, t) => (Math.abs(t - near) < Math.abs(best - near) ? t : best));
}

// List upcoming trips for a stop and route from a decoded live feed
function upcomingTrips(feed, stopId, routeId, arrivals, now) {
    const trips = [];
    for (const { tripUpdate } of feed.entity) {
        if (!tripUpdate || tripUpdate.trip.routeId !== routeId) {
            continue;
        }
        const tripId = tripUpdate.trip.tripId;
        const canceled = tripUpdate.trip.scheduleRelationship === CANCELED;
        const stop = tripUpdate.stopTimeUpdate.find((update) => update.stopId === stopId);
        // A canceled trip may not list its stops, so look it up in the schedule
        if (!stop && !(canceled && arrivals.has(tripId))) {
            continue;
        }
        const event = stop && (stop.arrival || stop.departure);
        const pTime = event && Number(event.time) ? Number(event.time) * 1000 : null;
        const sTime = scheduledTime(arrivals.get(tripId), pTime || now);
        const cancelled = canceled || stop.scheduleRelationship === SKIPPED;
        const time = cancelled ? sTime || pTime : pTime || sTime;
        if (time && time >= now - MINUTE) {
            trips.push({ sTime, pTime, status: cancelled ? 'CANCELLED' : 'SCHEDULED', time });
        }
    }
    return trips.sort((a, b) => a.time - b.time);
}

module.exports = NodeHelper.create({

    start: function () {
        console.log('MMM-Next-Ride helper, started...');
        this.schedules = {};
    },

    // Get the schedule for a stop, downloading it at most once a day
    getSchedule: function (stopId) {
        const cache = this.schedules[stopId] || (this.schedules[stopId] = {
            data: { name: null, arrivals: new Map() },
            refreshAt: 0,
            pending: null
        });
        if (!cache.pending && Date.now() >= cache.refreshAt) {
            cache.pending = axios.get(SCHEDULE_URL, { responseType: 'arraybuffer', timeout: 2 * MINUTE })
                .then((response) => parseSchedule(response.data, stopId))
                .then((data) => {
                    cache.data = data;
                    cache.refreshAt = Date.now() + SCHEDULE_MAX_AGE;
                    if (!data.arrivals.size) {
                        console.log('[MMM-Next-Ride] ** ERROR ** : no scheduled trips for stop ' + stopId + ', check the route setting');
                    }
                })
                .catch((error) => {
                    // Carry on with the old schedule, or with predictions only
                    cache.refreshAt = Date.now() + SCHEDULE_RETRY;
                    console.log('[MMM-Next-Ride] ** ERROR ** : schedule: ' + error);
                })
                .then(() => {
                    cache.pending = null;
                    return cache.data;
                });
        }
        return cache.pending || Promise.resolve(cache.data);
    },

    getRouteData: async function (payload) {
        const stopId = String(payload.route);
        try {
            const schedule = await this.getSchedule(stopId);
            const response = await axios.get(LIVE_URL, { responseType: 'arraybuffer', timeout: MINUTE });
            const feed = rt.FeedMessage.decode(response.data);
            this.sendSocketNotification('GOT-NEXT-RIDE', {
                route: payload.route,
                branch: payload.branch,
                data: {
                    name: schedule.name || 'Stop ' + stopId,
                    trips: upcomingTrips(feed, stopId, payload.branch, schedule.arrivals, Date.now())
                }
            });
        } catch (error) {
            console.log('[MMM-Next-Ride] ** ERROR ** : ' + error);
        }
    },

    socketNotificationReceived: function (notification, payload) {
        if (notification === 'GET-NEXT-RIDE') {
            this.getRouteData(payload);
        }
    }

});
