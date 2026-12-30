/* Magic Mirror Module: MMM-Next-Ride
 * Version: 2.0.0
 *
 * By Michael Byers https://github.com/MichaelByers/
 * MIT Licensed.
 */
const MINUTE = 60000;

Module.register('MMM-Next-Ride', {

	defaults: {
        route:    35212, // RTD platform (stop) ID, which also sets the direction
        branch: '101E', // GTFS route ID
        interval: 300000 // Every 5 mins
    },
    
    // Define required scripts.
    getScripts: function() {
        return ["moment.js"];
    },

    start:  function() {
        Log.log('Starting module: ' + this.name);
        let self = this;

        // Set up the local values, here we construct the request url to use
        this.loaded = false;
        this.route = null;

        // Trigger the first request
        this.getRouteData(this);
        setInterval(function() {
            self.getRouteData(self);
          }, self.config.interval);
    },

    getStyles: function() {
        return ['MMM-Next-Ride.css', 'font-awesome.css'];
    },


    getRouteData: function(_this) {
        // Make the initial request to the helper then set up the timer to perform the updates
        let hour = moment().hour();

        if( (hour >= 5) && (hour <=22) ) {
                _this.sendSocketNotification('GET-NEXT-RIDE', {route: _this.config.route, branch: _this.config.branch});
        }
    },


    getDom: function() {
        // Set up the local wrapper
        let wrapper = null;

        // If we have some data to display then build the results
        if (this.loaded) {
            wrapper = document.createElement('table');
	 	    wrapper.className = 'busroute';

            // The helper sends upcoming trips already sorted
            const timeTable = this.route.trips;
            let max = 0;
            const stopName = this.route.name;
            max = timeTable.length;
            //only show next 3
            if(max > 3) {
                max = 3;
            }
            //Name
            let row = wrapper.insertRow();
            let td = row.insertCell();
            td.style.textAlign = "left";
            td.style.fontSize = "25px";
            td.textContent = stopName;

            let tripTable = document.createElement('table');
            //Trips
            row = tripTable.insertRow();
            td = row.insertCell();
            td.style.fontSize = "15px";
            td.textContent = "Next Trip";
            td = row.insertCell();
            td.style.fontSize = "15px";
            td.textContent = "2nd Trip";
            td = row.insertCell();
            td.style.fontSize = "15px";
            td.textContent = "3rd Trip";
            //Status
            let row1 = tripTable.insertRow();
            let row2 = tripTable.insertRow();
            for(let i=0; i<max; i++) {
                let sTime = moment(timeTable[i].sTime || timeTable[i].pTime).format('hh:mm');
                let dTimeStr = "On Time";
                let td1 = row1.insertCell();
                td1.style.fontSize = "25px";
                td1.style.color = 'green';
                let td2 = row2.insertCell();
                td2.style.fontSize = "25px";

                if(timeTable[i].status === "CANCELLED") {
                    td1.textContent = timeTable[i].status;
                    td1.style.color = 'red';
                } else {
                    if(!timeTable[i].sTime) {
                        // No scheduled time to compare with, so the time shown is the prediction
                        dTimeStr = "Predicted";
                    } else if(timeTable[i].pTime){
                        if(Math.abs(timeTable[i].pTime - timeTable[i].sTime) < MINUTE) {
                            dTimeStr = ' On Time'
                            td1.style.color = 'green';
                        } else if(timeTable[i].pTime > timeTable[i].sTime){
                            dTimeStr = " :"+ this.calculateDelta(timeTable[i].pTime, timeTable[i].sTime) + " late";
                            td1.style.color = 'red';
                        } else {
                            dTimeStr = " :"+ this.calculateDelta(timeTable[i].sTime, timeTable[i].pTime) + " early";
                            td1.style.color = 'green';
                        }
                    }
                    td1.textContent = dTimeStr;
                }
                td2.textContent = sTime;
            }
            wrapper.append(tripTable);    
        } else {
            // Otherwise lets just use a simple div
            wrapper = document.createElement('div');
            wrapper.innerHTML = 'LOADING...';
        }

        return wrapper;
    },

    calculateDelta: function(a,b){
        let deltaStr = '';
        let delta = Math.trunc((a - b) / MINUTE);
        if(delta < 10) {
            deltaStr = '0' + delta.toString();
        } else {
            deltaStr = delta.toString();
        }
        return deltaStr;
    },

    socketNotificationReceived: function(notification, payload) {
        // check to see if the response was for us and is for the same stop and route
        if (notification === 'GOT-NEXT-RIDE' && payload.route === this.config.route && payload.branch === this.config.branch) {
                // we got some data so set the flag, stash the data to display then request the dom update
                this.loaded = true;
                this.route = payload.data;
                this.updateDom(1000);
            }
        }
    });
