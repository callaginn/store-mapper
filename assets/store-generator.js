// Store Data Generator - handles store generation and data management
class StoreDataGenerator {
	constructor() {
		this.storeWeights = {
			'Kroger': 4,
			'Walmart': 4,
			"McDade's Market": 3,
			"Sullivan's Grocery": 3,
			'Food Depot': 1,
			'Whole Foods': 1,
			'Piggly Wiggly': 1,
			'Supervalu': 1,
			"Vowell's Market Place": 1,
			'Corner Market': 1
		};
		this.cities = [];
		this.storeData = [];
	}

	async initializeStoreData() {
		try {
			const res = await fetch('./data/cities.json', { cache: 'no-cache' });
			if (res.ok) {
				const data = await res.json();
				this.cities = Array.isArray(data) ? data : [];
				console.log(`Loaded ${this.cities.length} cities`);
			}
		} catch (error) {
			console.warn('Failed to load cities.json:', error);
			this.cities = [];
		}
		
		this.storeData = this.generateStoreData(this.cities);
		return this.storeData;
	}

	getWeightedStoreNamesForCity() {
		const numStores = Math.floor(Math.random() * 4) + 1;
		const weightedPool = Object.entries(this.storeWeights)
			.flatMap(([name, weight]) => Array(weight).fill(name));
		
		const selectedNames = [];
		const usedNames = new Set();
		
		while (selectedNames.length < numStores && selectedNames.length < Object.keys(this.storeWeights).length) {
			const selectedName = weightedPool[Math.floor(Math.random() * weightedPool.length)];
			if (!usedNames.has(selectedName)) {
				selectedNames.push(selectedName);
				usedNames.add(selectedName);
			}
		}
		
		return selectedNames;
	}

	generateStoreData(cities) {
		let storeId = 1;
		const stores = cities.flatMap(cityInfo =>
			this.getWeightedStoreNamesForCity().map(storeName => ({
				id: storeId++,
				name: storeName,
				city: cityInfo.city,
				state: cityInfo.state
			}))
		);
		
		console.log(`Generated ${stores.length} stores across ${cities.length} cities`);
		return stores;
	}

	getCities() { return this.cities; }
	getStoreData() { return this.storeData; }

	groupStoresByCity(stores) {
		return stores.reduce((grouped, store) => {
			const key = `${store.city}, ${store.state}`;
			(grouped[key] ??= []).push(store);
			return grouped;
		}, {});
	}

	getStoreCoordinates(store, cacheManager, cities) {
		return cacheManager.resolveStoreCoordinates(store, cities);
	}
}
