// Cache Manager - simplified coordinate caching
class CacheManager {
	constructor() {
		this.cache = this.loadFromStorage() || {};
	}

	loadFromStorage() {
		try {
			return JSON.parse(localStorage.getItem('storeLocatorCoordinateCache'));
		} catch { return null; }
	}

	save() {
		try {
			localStorage.setItem('storeLocatorCoordinateCache', JSON.stringify(this.cache));
		} catch { /* ignore */ }
	}

	get(key) { return this.cache[key]; }

	set(key, coords) {
		this.cache[key] = coords;
		this.save();
	}

	resolveStoreCoordinates(store, cities) {
		const key = `${store.city}, ${store.state}`;
		let coords = this.get(key);
		
		if (!coords) {
			const city = cities.find(c => c.city === store.city && c.state === store.state);
			if (city?.lat && city?.lng) {
				coords = { lat: city.lat, lng: city.lng };
				this.set(key, coords);
			}
		}
		
		return coords ? {
			lat: coords.lat + (Math.random() - 0.5) * 0.02,
			lng: coords.lng + (Math.random() - 0.5) * 0.02
		} : { lat: 32.7767, lng: -85.3880 };
	}
}

// Nominatim API - simplified geocoding
class NominatimAPI {
	constructor(cacheManager) {
		this.baseUrl = 'https://nominatim.openstreetmap.org/search';
		this.cache = cacheManager;
		this.delay = 250;
		this.lastRequest = 0;
	}

	async wait() {
		const elapsed = Date.now() - this.lastRequest;
		if (elapsed < this.delay) {
			await new Promise(resolve => setTimeout(resolve, this.delay - elapsed));
		}
	}

	async fetchCoordinates(city, state) {
		const key = `${city}, ${state}`;
		const cached = this.cache.get(key);
		if (cached) return cached;

		await this.wait();
		this.lastRequest = Date.now();

		try {
			const query = `${city}, ${state}, United States`;
			const response = await fetch(`${this.baseUrl}?q=${encodeURIComponent(query)}&format=json&limit=1&countrycodes=us`);
			const data = await response.json();
			
			if (data?.[0]) {
				const coords = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
				this.cache.set(key, coords);
				return coords;
			}
		} catch (error) {
			console.warn(`Failed to geocode ${key}:`, error);
		}
		
		const fallback = { lat: 32.7767, lng: -85.3880 };
		this.cache.set(key, fallback);
		return fallback;
	}

	async batchFetchCoordinates(cities) {
		const unique = [...new Set(cities.map(c => `${c.city}, ${c.state}`))];
		
		for (const cityKey of unique) {
			const [city, state] = cityKey.split(', ');
			const coords = await this.fetchCoordinates(city, state);
			const cityObj = cities.find(c => c.city === city && c.state === state);
			if (cityObj) Object.assign(cityObj, coords);
		}
		
		return this.cache.cache;
	}

	async geocodeQuery(query) {
		const zipPattern = /^\d{5}(-\d{4})?$/;
		const cityStatePattern = /^(.+?),\s*(.+)$/;
		
		let searchQuery;
		if (zipPattern.test(query.trim())) {
			searchQuery = `${query.trim()}, United States`;
		} else if (cityStatePattern.test(query)) {
			const [, city, state] = query.match(cityStatePattern);
			searchQuery = `${city.trim()}, ${state.trim()}, United States`;
		} else {
			searchQuery = `${query}, United States`;
		}

		await this.wait();
		this.lastRequest = Date.now();

		try {
			const response = await fetch(`${this.baseUrl}?q=${encodeURIComponent(searchQuery)}&format=json&limit=1&countrycodes=us`);
			const data = await response.json();
			return data?.[0] ? { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) } : null;
		} catch (error) {
			console.error('Geocoding error:', error);
			return null;
		}
	}
}

// Store Locator - simplified main application
class StoreLocator {
	constructor() {
		this.map = null;
		this.stores = [];
		this.filteredStores = [];
		this.markers = [];
		this.searchMarker = null;
		this.connectionLines = [];
		this.searchCenter = null;
		this.hasSearched = false;
		
		this.cache = new CacheManager();
		this.api = new NominatimAPI(this.cache);
		this.storeGenerator = new StoreDataGenerator();
		this.cities = [];
	}

	// Haversine distance formula
	distance(lat1, lng1, lat2, lng2) {
		const R = 3959; // Earth's radius in miles
		const dLat = (lat2 - lat1) * Math.PI / 180;
		const dLng = (lng2 - lng1) * Math.PI / 180;
		const a = Math.sin(dLat/2) ** 2 + 
				  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
				  Math.sin(dLng/2) ** 2;
		return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
	}

	async init() {
		await this.storeGenerator.initializeStoreData();
		this.stores = this.storeGenerator.getStoreData();
		this.cities = this.storeGenerator.getCities();
		this.filteredStores = this.stores;
		
		this.initMap();
		this.setupEvents();
		this.populateAutocomplete();
		this.loadCoordinates();
	}

	async loadCoordinates() {
		this.showLoading(true);
		this.updateDisplay();
		
		try {
			await this.api.batchFetchCoordinates(this.cities);
		} catch (error) {
			console.error('Failed to load coordinates:', error);
		} finally {
			this.showLoading(false);
			this.updateDisplay();
		}
	}

	showLoading(show) {
		const existing = document.getElementById('loading-message');
		if (show && !existing) {
			const loading = document.createElement('div');
			loading.id = 'loading-message';
			loading.innerHTML = `
				<div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); 
					 background: white; padding: 20px; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);
					 z-index: 1000; text-align: center;">
					<div>Loading store locations...</div>
					<div style="width: 40px; height: 40px; border: 4px solid #f3f3f3; border-top: 4px solid #667eea; 
						 border-radius: 50%; animation: spin 1s linear infinite; margin: 15px auto 0;"></div>
				</div>
				<style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
			`;
			document.getElementById('map').appendChild(loading);
		} else if (!show && existing) {
			existing.remove();
		}
	}

	initMap() {
		this.map = L.map('map', { maxZoom: 10 }).setView([32.7767, -85.3880], 5);
		
		L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
			maxZoom: 10
		}).addTo(this.map);

		// Icons
		this.storeIcon = L.icon({
			iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
			shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
			iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
			className: 'blue-marker'
		});

		this.searchIcon = L.icon({
			iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
			shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
			iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
			className: 'red-marker'
		});

		// Zoom control
		const zoomControl = L.control({position: 'bottomright'});
		zoomControl.onAdd = (map) => {
			const div = L.DomUtil.create('div', 'zoom-level-control');
			Object.assign(div.style, {
				background: 'rgba(255, 255, 255, 0.8)', padding: '5px 8px', borderRadius: '4px',
				border: '2px solid rgba(0,0,0,0.2)', fontSize: '12px', fontWeight: 'bold'
			});
			div.innerHTML = `Zoom: ${map.getZoom()}`;
			return div;
		};
		zoomControl.addTo(this.map);
		
		this.map.on('zoomend', () => {
			const div = document.querySelector('.zoom-level-control');
			if (div) div.innerHTML = `Zoom: ${this.map.getZoom()}`;
		});
	}

	populateAutocomplete() {
		const datalist = document.getElementById('storeNames');
		if (!datalist) return;
		
		const names = [...new Set(this.stores.map(s => s.name))].sort();
		datalist.innerHTML = names.map(name => `<option value="${name}">`).join('');
	}

	setupEvents() {
		const elements = {
			form: document.querySelector('form'),
			searchBtn: document.getElementById('searchBtn'),
			clearBtn: document.getElementById('clearBtn'),
			searchInput: document.getElementById('searchInput'),
			storeFilter: document.getElementById('storeNameFilter'),
			sortSelect: document.getElementById('sortSelect'),
			switchToMap: document.getElementById('switchToMapBtn'),
			switchToList: document.getElementById('switchToListBtn')
		};

		// Search events
		[elements.form, elements.searchBtn].forEach(el => 
			el?.addEventListener(el === elements.form ? 'submit' : 'click', e => {
				e.preventDefault();
				this.search();
			})
		);

		elements.clearBtn?.addEventListener('click', e => {
			e.preventDefault();
			this.clearSearch();
		});

		elements.searchInput?.addEventListener('keypress', e => {
			if (e.key === 'Enter') {
				e.preventDefault();
				this.search();
			}
		});

		// Filter/sort events
		[elements.storeFilter, elements.sortSelect].forEach(el =>
			el?.addEventListener(el === elements.storeFilter ? 'input' : 'change', () => this.applyFilters())
		);

		// Mobile view switching
		elements.switchToMap?.addEventListener('click', () => this.switchMobileView('map'));
		elements.switchToList?.addEventListener('click', () => this.switchMobileView('list'));

		// Scroll fade effect
		document.querySelector('.store-locations-card > .card-body')
			?.addEventListener('scroll', () => this.updateScrollFade());
	}

	switchMobileView(view) {
		const main = document.querySelector('.main');
		const sidebar = document.querySelector('.sidebar');
		
		if (view === 'map') {
			main.classList.add('show-mobile');
			sidebar.classList.add('hide-mobile');
			setTimeout(() => this.map.invalidateSize(), 100);
		} else {
			main.classList.remove('show-mobile');
			sidebar.classList.remove('hide-mobile');
		}
	}

	updateScrollFade() {
		const container = document.querySelector('.store-locations-card > .card-body');
		const fade = document.getElementById('storeListFade');
		if (!container || !fade) return;

		const isScrollable = container.scrollHeight > container.clientHeight;
		const isAtBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 5;
		fade.classList.toggle('hidden', !isScrollable || isAtBottom);
	}

	applyFilters() {
		let stores = this.filteredStores || this.stores;
		
		// Name filter
		const nameFilter = document.getElementById('storeNameFilter')?.value.trim().toLowerCase();
		if (nameFilter) {
			stores = stores.filter(s => s.name.toLowerCase().includes(nameFilter));
		}

		// Sort
		const sortBy = document.getElementById('sortSelect')?.value;
		if (sortBy === 'name') {
			stores = [...stores].sort((a, b) => a.name.localeCompare(b.name));
		} else if (sortBy === 'distance' && this.searchCenter) {
			stores = [...stores].sort((a, b) => {
				const coordsA = this.cache.resolveStoreCoordinates(a, this.cities);
				const coordsB = this.cache.resolveStoreCoordinates(b, this.cities);
				return this.distance(this.searchCenter.lat, this.searchCenter.lng, coordsA.lat, coordsA.lng) -
					   this.distance(this.searchCenter.lat, this.searchCenter.lng, coordsB.lat, coordsB.lng);
			});
		}

		// Update distance option availability
		const distanceOption = document.querySelector('#sortSelect option[value="distance"]');
		if (distanceOption) {
			distanceOption.disabled = !this.searchCenter;
			if (!this.searchCenter && sortBy === 'distance') {
				document.getElementById('sortSelect').value = 'default';
			}
		}

		this.updateDisplay(stores);
	}

	updateDisplay(stores = this.filteredStores) {
		this.displayMarkers(stores);
		this.updateStoreList(stores);
	}

	displayMarkers(stores) {
		this.clearMarkers();
		
		const grouped = this.storeGenerator.groupStoresByCity(stores);
		
		Object.entries(grouped).forEach(([cityKey, cityStores]) => {
			const store = cityStores[0];
			const coords = this.cache.resolveStoreCoordinates(store, this.cities);
			
			const marker = L.marker([coords.lat, coords.lng], { icon: this.storeIcon }).addTo(this.map);
			
			let distanceText = '';
			if (this.searchCenter) {
				const dist = this.distance(this.searchCenter.lat, this.searchCenter.lng, coords.lat, coords.lng);
				distanceText = `<p class="mb-1 text-success small"><i class="fas fa-map-marker-alt"></i> ${dist.toFixed(1)} miles away</p>`;
			}

			const popupContent = cityStores.length === 1 ? 
				`<div class="p-2">
					<h6 class="mb-1">${store.name}</h6>
					<p class="mb-2 text-muted small">${store.city}, ${store.state}</p>
					${distanceText}
					<button onclick="storeLocator.showStoreDetails(${store.id})" class="btn btn-primary btn-sm">View Details</button>
				</div>` :
				`<div class="p-2">
					<h6 class="mb-1">${cityKey}</h6>
					<p class="mb-2 text-muted small">${cityStores.length} stores in this area</p>
					${distanceText}
					<button onclick="storeLocator.showCityStores('${cityKey}')" class="btn btn-primary btn-sm">View All Stores</button>
				</div>`;

			marker.bindPopup(popupContent);
			marker._storeData = { coords, hasSearchCenter: !!this.searchCenter };
			
			if (this.searchCenter) {
				marker.on('mouseover', () => this.showConnectionLine(marker));
				marker.on('mouseout', () => this.hideConnectionLines());
			}
			
			this.markers.push(marker);
		});
		
		this.initTooltips();
	}

	showConnectionLine(marker) {
		if (!this.searchCenter) return;
		this.hideConnectionLines();
		
		const line = L.polyline([
			[this.searchCenter.lat, this.searchCenter.lng],
			[marker._storeData.coords.lat, marker._storeData.coords.lng]
		], { color: '#dc3545', weight: 3, opacity: 0.8, dashArray: '5, 10' }).addTo(this.map);
		
		this.connectionLines.push(line);
	}

	hideConnectionLines() {
		this.connectionLines.forEach(line => this.map.removeLayer(line));
		this.connectionLines = [];
	}

	initTooltips() {
		if (!this.searchCenter) return;
		
		setTimeout(() => {
			this.markers.forEach(marker => {
				const element = marker.getElement();
				if (element && marker._storeData?.hasSearchCenter) {
					const dist = this.distance(
						this.searchCenter.lat, this.searchCenter.lng,
						marker._storeData.coords.lat, marker._storeData.coords.lng
					);
					
					element.setAttribute('data-bs-toggle', 'tooltip');
					element.setAttribute('data-bs-placement', 'top');
					element.setAttribute('title', `${dist.toFixed(1)} miles away`);
					new bootstrap.Tooltip(element);
				}
			});
		}, 100);
	}

	clearMarkers() {
		this.markers.forEach(marker => {
			const element = marker.getElement();
			if (element) {
				const tooltip = bootstrap.Tooltip.getInstance(element);
				tooltip?.dispose();
			}
			this.map.removeLayer(marker);
		});
		this.markers = [];
		this.hideConnectionLines();
	}

	updateStoreList(stores) {
		const container = document.getElementById('storeList');
		const resultsCount = document.getElementById('resultsCount');

		if (stores.length === 0) {
			container.innerHTML = this.hasSearched ? 
				'<div class="text-center text-muted"><p>No stores found matching your search.</p></div>' : '';
			resultsCount.textContent = this.hasSearched ? 'No stores found matching your criteria' : 'Loading stores...';
			return;
		}

		resultsCount.textContent = this.generateFilterSummary(stores);
		container.className = 'd-flex flex-column';
		container.innerHTML = stores.map(store => `
			<div class="store-item" onclick="storeLocator.showStoreDetails(${store.id})" style="cursor: pointer;">
				<div class="p-3">
					<h6 class="card-title mb-1">${store.name}</h6>
					<p class="card-text small text-muted mb-0">${store.city}, ${store.state}</p>
				</div>
			</div>
		`).join('');

		setTimeout(() => this.updateScrollFade(), 100);
	}

	generateFilterSummary(stores) {
		let summary = `Showing ${stores.length} store${stores.length === 1 ? '' : 's'}`;
		
		const nameFilter = document.getElementById('storeNameFilter')?.value.trim();
		if (nameFilter) summary += ` matching "${nameFilter}"`;
		
		const searchInput = document.getElementById('searchInput')?.value.trim();
		const radius = document.getElementById('radiusSelect')?.value;
		if (searchInput && this.hasSearched) {
			summary += radius !== 'all' ? ` within ${radius} miles of ${searchInput}` : ` near ${searchInput}`;
		}
		
		const sortBy = document.getElementById('sortSelect')?.value;
		if (sortBy === 'name') summary += ', sorted by name';
		else if (sortBy === 'distance' && this.searchCenter) summary += ', sorted by distance';
		
		return summary;
	}

	async search() {
		const query = document.getElementById('searchInput')?.value.trim();
		const radius = document.getElementById('radiusSelect')?.value;
		
		if (!query) {
			this.clearSearch();
			return;
		}

		this.hasSearched = true;

		try {
			const coords = await this.api.geocodeQuery(query);
			if (!coords) {
				this.updateDisplay([]);
				return;
			}

			this.searchCenter = coords;

			if (this.searchMarker) this.map.removeLayer(this.searchMarker);
			this.searchMarker = L.marker([coords.lat, coords.lng], { icon: this.searchIcon }).addTo(this.map);
			this.searchMarker.bindPopup(`
				<div class="popup-content">
					<h6 class="mb-2">Search Location</h6>
					<p class="mb-0">${query}</p>
				</div>
			`);

			if (radius === 'all') {
				this.filteredStores = this.stores;
			} else {
				const radiusMiles = parseInt(radius);
				this.filteredStores = this.stores.filter(store => {
					const storeCoords = this.cache.resolveStoreCoordinates(store, this.cities);
					return this.distance(coords.lat, coords.lng, storeCoords.lat, storeCoords.lng) <= radiusMiles;
				});
			}

			this.applyFilters();
			this.centerMapOnSearch(coords, radius);
		} catch (error) {
			console.error('Search error:', error);
			this.updateDisplay([]);
		}
	}

	centerMapOnSearch(coords, radius) {
		if (radius === 'all') {
			this.map.setView([32.7767, -85.3880], 5);
		} else {
			const radiusMiles = parseInt(radius);
			const zoom = Math.min(
				radiusMiles <= 20 ? 10 :
				radiusMiles <= 50 ? 9 :
				radiusMiles <= 100 ? 8 :
				radiusMiles <= 200 ? 7 :
				radiusMiles <= 400 ? 6 : 5, 10
			);
			this.map.setView([coords.lat, coords.lng], zoom);
		}
	}

	clearSearch() {
		['searchInput', 'storeNameFilter'].forEach(id => {
			const el = document.getElementById(id);
			if (el) el.value = '';
		});
		const sortSelect = document.getElementById('sortSelect');
		if (sortSelect) sortSelect.value = 'default';
		
		this.hasSearched = false;
		this.filteredStores = this.stores;
		this.searchCenter = null;
		
		if (this.searchMarker) {
			this.map.removeLayer(this.searchMarker);
			this.searchMarker = null;
		}
		
		this.hideConnectionLines();
		this.updateDisplay();
		this.map.setView([32.7767, -85.3880], 5);
	}

	showStoreDetails(storeId) {
		const store = this.stores.find(s => s.id === storeId);
		if (!store) return;

		document.getElementById('storeModalLabel').textContent = store.name;
		document.getElementById('modalBody').innerHTML = `
			<div class="mb-3">
				<h6>Location</h6>
				<p class="text-muted mb-0">${store.city}, ${store.state}</p>
			</div>
		`;

		new bootstrap.Modal(document.getElementById('storeModal')).show();
	}

	showCityStores(cityKey) {
		const grouped = this.storeGenerator.groupStoresByCity(this.filteredStores);
		const cityStores = grouped[cityKey] || [];
		if (cityStores.length === 0) return;

		document.getElementById('storeModalLabel').textContent = `Stores in ${cityKey}`;
		document.getElementById('modalBody').innerHTML = `
			<div class="list-group">
				${cityStores.map(store => `
					<div class="list-group-item">
						<h6 class="mb-1">${store.name}</h6>
						<small class="text-muted">${store.city}, ${store.state}</small>
					</div>
				`).join('')}
			</div>
		`;

		new bootstrap.Modal(document.getElementById('storeModal')).show();
	}
}
// Initialize the store locator when the page loads
let storeLocator;

document.addEventListener('DOMContentLoaded', async () => {
	storeLocator = new StoreLocator();
	await storeLocator.init();
	window.storeLocator = storeLocator; // Make globally accessible
});
