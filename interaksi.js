document.addEventListener('DOMContentLoaded', () => {
    // 1. INISIALISASI PETA LEAFLET (Berpusat di Kota & Kab. Sorong)
    const map = L.map('map', {
        center: [-0.945, 131.325],
        zoom: 11,
        zoomControl: true
    });
    map.createPane('adminFillPane').style.zIndex = 390;
    map.createPane('districtFillPane').style.zIndex = 395;
    map.createPane('districtOutlinePane').style.zIndex = 420;
    map.createPane('parentOutlinePane').style.zIndex = 425;
    map.createPane('dailySmokePane').style.zIndex = 410;
    map.createPane('dailyWindPane').style.zIndex = 415;
    map.createPane('focusHaloPane').style.zIndex = 430;
    map.createPane('focusPane').style.zIndex = 440;
    map.createPane('dailyHotspotPane').style.zIndex = 450;
    map.createPane('firmsHotspotPane').style.zIndex = 450;
    map.createPane('dailyFacilityPane').style.zIndex = 455;
    map.createPane('verifiedFacilityPane').style.zIndex = 460;

    // Basemaps (bebas API key & andal di localhost)
    const darkBasemap = L.layerGroup([
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
            attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ | PjBL SIG ITB 2026',
            maxZoom: 16
        }),
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 16,
            pane: 'overlayPane'
        })
    ]).addTo(map);

    const streetBasemap = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, DeLorme, NAVTEQ, USGS, Intermap, iPC, NRCAN, Esri Japan, METI, Esri China (Hong Kong), Esri (Thailand), TomTom',
        maxZoom: 18
    });

    const topoBasemap = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, Intermap, iPC, USGS, FAO, NPS, NRCAN, GeoBase, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community',
        maxZoom: 18
    });

    const satelliteBasemap = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
        maxZoom: 18
    });

    L.control.layers({
        "Dark Gray Canvas (Kontras Asap)": darkBasemap,
        "Peta Jalan (Esri Street)": streetBasemap,
        "Topografi (Esri Topo)": topoBasemap,
        "Citra Satelit (Esri)": satelliteBasemap
    }, null, { position: 'topleft' }).addTo(map);

    // Skala Garis (kelipatan 1 km: 1, 2, 3, ... km)
    const EvenKmScale = L.Control.Scale.extend({
        _getRoundNum: function (num) {
            if (num >= 1000) {
                const km = num / 1000;
                const step = km >= 20 ? 5 : 1;
                return Math.max(1, Math.floor(km / step) * step) * 1000;
            }
            const pow10 = Math.pow(10, (Math.floor(num) + '').length - 1);
            let d = Math.floor(num / pow10);
            return Math.max(1, d) * pow10;
        }
    });
    new EvenKmScale({ imperial: false, position: 'bottomleft', maxWidth: 100 }).addTo(map);

    // Update Koordinat Kursor
    map.on('mousemove', (e) => {
        document.getElementById('cursor-coords').textContent = `${e.latlng.lat.toFixed(4)}°, ${e.latlng.lng.toFixed(4)}°`;
    });

    // 2. DATA SPASIAL SIMULASI REALISTIS WILAYAH KOTA & KABUPATEN SORONG
    // Data Distrik (Poligon representatif Kota Sorong & Distrik sekitar di Kab. Sorong)
    const districtsData = window.dataSkenario.districtsData;

    // Data Objek Vital & Infrastruktur (Kota & Kab. Sorong)
    const vitalFacilities = window.dataSkenario.vitalFacilities;

    // Data Titik Api Awal (Sumber Emisi di Zona Hutan/Semak Klamono, Salawati, Mariat)
    const initialHotspots = window.dataSkenario.initialHotspots;

    let hotspots = JSON.parse(JSON.stringify(initialHotspots)).map(h => Object.assign({ active: true, isDefault: true }, h));

    // State Simulasi (draf editor) vs Skenario Tersimpan (untuk Play Hari 1-6)
    let simState = {
        windDir: 315,    // Derajat (0 = Utara, 90 = Timur, 180 = Selatan, 270 = Barat, 315 = Barat Laut)
        windSpeed: 6.5,  // m/s
        frpMult: 1.0,    // Multiplier FRP
        plumeOpacity: 0.65
    };
    let savedScenario = null;
    let scenarioHasUnsavedChanges = false;
    let scenarioTimeStep = 0; // 0..23 (6 hari x 4 waktu WIT)
    const MANUAL_TOTAL_STEPS = 24;
    const MANUAL_DAY_HOURS = ['06:00', '12:00', '18:00', '22:00'];

    function getActiveDraftHotspots() {
        return hotspots.filter(h => h.active !== false);
    }

    function stepToProgress(stepFloat) {
        const clamped = Math.max(0, Math.min(MANUAL_TOTAL_STEPS - 1, stepFloat));
        return 0.16 + 0.84 * (clamped / (MANUAL_TOTAL_STEPS - 1));
    }

    // Layer Groups Leaflet
    const layerGroups = {
        burned: L.layerGroup().addTo(map),
        aod: L.layerGroup(), // Default off, bisa dinyalakan user
        plume: L.layerGroup().addTo(map),
        wind: L.layerGroup().addTo(map),
        hotspots: L.layerGroup().addTo(map),
        firmsHotspots: L.layerGroup().addTo(map),
        facilities: L.layerGroup().addTo(map),
        adminParents: L.layerGroup(),
        adminDistricts: L.layerGroup(),
        regionFocus: L.layerGroup().addTo(map),
        dailySmoke: L.layerGroup(),
        dailyWind: L.layerGroup(),
        dailyHotspots: L.layerGroup(),
        dailyFacilities: L.layerGroup(),
        osmFacilities: L.layerGroup(),
        dailyOsmFacilities: L.layerGroup()
    };

    const parentStatus = document.getElementById('admin-parent-status');
    const districtStatus = document.getElementById('district-status');
    const parentLayerCheckbox = document.getElementById('layer-admin-parents');
    const districtLayerCheckbox = document.getElementById('layer-admin-districts');
    const regionFilter = document.getElementById('region-filter');
    const appModeSelect = document.getElementById('app-mode-select');
    const firmsHotspotsToggle = document.getElementById('layer-firms-hotspots');
    const osmFacilitiesToggle = document.getElementById('layer-osm-facilities');
    const dailyDateSlider = document.getElementById('daily-date-slider');
    const dailyDatePicker = document.getElementById('daily-date-picker');
    const dailyPlayButton = document.getElementById('daily-play-btn');
    const dailySmokeMethod = document.getElementById('daily-smoke-method');
    const dailySmokeToggle = document.getElementById('daily-smoke-toggle');
    const dailyHotspotsToggle = document.getElementById('daily-hotspots-toggle');
    const dailyOpacitySlider = document.getElementById('daily-opacity-slider');
    let aoiBounds = null;
    const parentFeaturesByCode = new Map();
    const parentBoundsByCode = new Map();
    const districtFeaturesByCode = new Map();
    const districtBoundsByCode = new Map();
    const districtLabelsByCode = new Map();
    const districtMinZoom = 11;
    const dailyDates = [];
    for (let day = 0; day < 25; day++) {
        dailyDates.push(new Date(Date.UTC(2026, 8, 21 + day)).toISOString().slice(0, 10));
    }
    const dailyRecords = [];
    const dailyRecordKeys = new Set();
    let osmFacilityFeatures = [];
    const firmsCanvasRenderer = L.canvas({ padding: 0.5 });
    const importedFileHashes = new Set();
    const smokeBounds = L.latLngBounds([[-1.9, 130.35], [-0.55, 132.5]]);
    let manualSmokeOverlay = null;
    let dailySmokeOverlay = null;
    let manualPlumeProgress = 1;
    let manualAnimationTimer = null;
    let manualAnimationStart = 0;
    const manualScenarioDuration = 2600;
    const smokeSourceScale = 52;
    const windArrowLocations = [
        [-0.87, 131.25], [-0.93, 131.32], [-1.01, 131.38],
        [-1.07, 131.44], [-0.96, 131.26], [-1.04, 131.31]
    ];
    let dailyCurrentIndex = 14; // Default ke 5 Oktober 2026 (puncak hotspot & asap Sorong)
    let dailyTimer = null;
    let dailyPlaybackStartedAt = 0;
    let dailyPlaybackElapsed = 0;
    let dailyDateReady = true;
    let dailyPlumeProgress = 1;
    const dailyFrameHoldDuration = 800;
    let dailySmokeSources = [];
    let dailySmokeState = null;
    let dailySmokeVisible = false;
    let dailyWindManifestPromise = null;
    let dailyWindManifestError = null;
    let dailyChart = null;
    let dailySourceLabel = 'Data hotspot belum tersedia';
    let hysplitManifestPromise = null;
    let hysplitAnimManifestPromise = null;
    let hysplitAnimTimer = null;
    let hysplitAnimSpeed = 1;
    let hysplitAnimFrames = [];
    let hysplitAnimPos = 0; // float index 0 .. N-1
    let hysplitAnimLayer = null;
    let dailyModelRequestId = 0;
    let isDailyMode = false;
    let manualSettingsSnapshot = null;
    const popByDistrictCode = new Map();
    let worldPopMeta = null;
    let manualPlaybackSpeed = 1;
    let dailyPlaybackSpeed = 0.5;

    function setAdminStatus(element, message, isError) {
        element.textContent = message;
        element.classList.remove('hidden', 'text-amber-200', 'text-red-300', 'text-slate-500');
        element.classList.add(isError ? 'text-red-300' : 'text-amber-200');
    }

    function addAdminLabel(group, point, text, className) {
        const content = document.createElement('span');
        content.textContent = text;
        const label = L.tooltip({
            permanent: true,
            direction: 'center',
            className,
            opacity: 1
        }).setLatLng(point).setContent(content);
        group.addLayer(label);
        return label;
    }

    function validateAoiData(data) {
        const expected = {
            '96.71': { type: 5, displayName: 'Kota Sorong', sourceName: 'Kota Sorong' },
            '96.01': { type: 4, displayName: 'Kabupaten Sorong', sourceName: 'Sorong' }
        };
        if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features) || data.features.length !== 2) {
            throw new Error('GeoJSON AOI harus berisi tepat dua fitur wilayah.');
        }

        const foundCodes = new Set();
        data.features.forEach(feature => {
            const properties = feature.properties || {};
            const code = String(properties.KDPKAB || '').trim();
            const expectedRegion = expected[code];
            const geometry = feature.geometry;
            if (!expectedRegion ||
                properties.TIPADM !== expectedRegion.type ||
                properties.NAMOBJ !== expectedRegion.sourceName ||
                properties.display_name !== expectedRegion.displayName ||
                properties.WADMPR !== 'Papua Barat Daya' ||
                !geometry ||
                (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') ||
                !Array.isArray(geometry.coordinates) ||
                geometry.coordinates.length === 0 ||
                !Array.isArray(properties.label_point) ||
                properties.label_point.length !== 2) {
                throw new Error('GeoJSON AOI berisi wilayah atau geometri yang tidak sesuai.');
            }
            if (foundCodes.has(code)) {
                throw new Error(`Kode wilayah AOI duplikat: ${code}.`);
            }
            foundCodes.add(code);
        });
        if (foundCodes.size !== 2) {
            throw new Error('GeoJSON AOI tidak memuat Kota Sorong dan Kabupaten Sorong.');
        }
    }

    function validateDistrictData(data) {
        if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features) || data.features.length === 0) {
            throw new Error('GeoJSON distrik BIG tidak berisi fitur.');
        }
        const foundCodes = new Set();
        data.features.forEach(feature => {
            const properties = feature.properties || {};
            const code = String(properties.KDPKAB || '').trim();
            const districtCode = String(properties.KDCPUM || '').trim();
            const geometry = feature.geometry;
            if (properties.TIPADM !== 3 ||
                properties.WADMPR !== 'Papua Barat Daya' ||
                (code !== '96.01' && code !== '96.71') ||
                !districtCode ||
                districtCode.indexOf(`${code}.`) !== 0 ||
                !properties.WADMKC ||
                !geometry ||
                (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') ||
                !Array.isArray(geometry.coordinates) ||
                geometry.coordinates.length === 0 ||
                !Array.isArray(properties.label_point) ||
                properties.label_point.length !== 2) {
                throw new Error('GeoJSON distrik memuat atribut atau geometri yang tidak sesuai.');
            }
            if (foundCodes.has(districtCode)) {
                throw new Error(`Kode distrik BIG duplikat: ${districtCode}.`);
            }
            foundCodes.add(districtCode);
        });
    }

    function getPolygonRings(geometry) {
        if (geometry.type === 'Polygon') return [geometry.coordinates];
        return geometry.coordinates;
    }

    function addBoundaryLines(group, feature, style, popupContent) {
        getPolygonRings(feature.geometry).forEach(rings => {
            rings.forEach(ring => {
                const line = L.polyline(ring.map(coordinate => [coordinate[1], coordinate[0]]), style);
                if (popupContent) line.bindPopup(popupContent);
                group.addLayer(line);
            });
        });
    }

    function createBoundaryPopup(name, parentName, code, label) {
        const content = document.createElement('div');
        content.className = 'text-xs';
        const title = document.createElement('div');
        title.className = 'font-bold text-amber-300';
        title.textContent = name;
        const description = document.createElement('div');
        description.className = 'mt-1 text-slate-300';
        description.textContent = label;
        const parent = document.createElement('div');
        parent.className = 'mt-1 text-slate-400';
        parent.textContent = `${parentName} · Kode PUM ${code}`;
        content.append(title, description, parent);
        return content;
    }

    function parentStyle(code) {
        const isCity = code === '96.71';
        return {
            color: isCity ? '#75638f' : '#87966e',
            weight: 0,
            fillColor: isCity ? '#c4b5fd' : '#a3b18a',
            fillOpacity: 0.18
        };
    }

    function districtStyle(code, index) {
        const cityColors = ['#d9cff1', '#c4b5dc', '#e3dcf1', '#b8a7d7'];
        const countyColors = ['#d5dfc2', '#c1d0a6', '#e1e8d4', '#b0c28f', '#cbd8b8'];
        const colors = code === '96.71' ? cityColors : countyColors;
        return {
            color: code === '96.71' ? '#75638f' : '#74835b',
            weight: 0,
            fillColor: colors[index % colors.length],
            fillOpacity: 0.12
        };
    }

    function updateDistrictLayerVisibility() {
        const selectedDistrictCode = regionFilter.value.indexOf('district:') === 0
            ? regionFilter.value.slice('district:'.length)
            : null;
        const shouldShow = districtLayerCheckbox.checked &&
            districtFeaturesByCode.size > 0 &&
            (map.getZoom() >= districtMinZoom || districtFeaturesByCode.has(selectedDistrictCode));
        if (shouldShow && !map.hasLayer(layerGroups.adminDistricts)) {
            layerGroups.adminDistricts.addTo(map);
        } else if (!shouldShow && map.hasLayer(layerGroups.adminDistricts)) {
            map.removeLayer(layerGroups.adminDistricts);
        }
    }

    async function loadJsonWithFallback(url, fallbackKey) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (err) {
            if (window.dataBatas && window.dataBatas[fallbackKey]) {
                return window.dataBatas[fallbackKey];
            }
            throw err;
        }
    }

    function loadParentBoundaries() {
    return loadJsonWithFallback('data/aoi-sorong.geojson', 'aoi')
        .then(data => {
            validateAoiData(data);
            data.features.forEach(feature => {
                const properties = feature.properties;
                const code = String(properties.KDPKAB);
                const name = properties.display_name;
                const boundsLayer = L.geoJSON(feature);
                parentFeaturesByCode.set(code, feature);
                parentBoundsByCode.set(code, boundsLayer.getBounds());
                const fill = L.geoJSON(feature, {
                    pane: 'adminFillPane',
                    interactive: false,
                    style: parentStyle(code)
                });
                layerGroups.adminParents.addLayer(fill);
                addBoundaryLines(layerGroups.adminParents, feature, {
                    pane: 'parentOutlinePane',
                    color: code === '96.71' ? '#75638f' : '#74835b',
                    weight: 3.2,
                    opacity: 1
                }, createBoundaryPopup(name, 'Wilayah kajian dampak', code, 'Batas administrasi BIG'));
                addAdminLabel(layerGroups.adminParents, properties.label_point, name.toUpperCase(), 'admin-parent-label');
            });
            aoiBounds = L.geoJSON(data).getBounds();
            if (parentLayerCheckbox.checked) layerGroups.adminParents.addTo(map);
            setAdminStatus(parentStatus, 'Batas BIG aktif · edisi Juni 2026', false);
            map.fitBounds(aoiBounds, { padding: [36, 36], maxZoom: 11 });
        })
        .catch(error => {
            console.error('Gagal memuat batas kota/kabupaten BIG:', error);
            setAdminStatus(parentStatus, 'Batas administrasi belum tersedia.', true);
            parentLayerCheckbox.disabled = true;
            const focusBtn = document.getElementById('focus-aoi-btn');
            if (focusBtn) focusBtn.disabled = true;
        });
    }

    function loadDistrictBoundaries() {
        return loadJsonWithFallback('data/distrik-sorong.geojson', 'distrik')
            .then(data => {
                validateDistrictData(data);
                const counts = { '96.01': 0, '96.71': 0 };
                data.features.sort((first, second) =>
                    String(first.properties.KDPKAB).localeCompare(String(second.properties.KDPKAB)) ||
                    first.properties.WADMKC.localeCompare(second.properties.WADMKC)
                ).forEach((feature, index) => {
                    const properties = feature.properties;
                    const code = String(properties.KDCPUM);
                    const parentCode = String(properties.KDPKAB);
                    const parentName = parentCode === '96.71' ? 'Kota Sorong' : 'Kabupaten Sorong';
                    const name = `Distrik ${properties.WADMKC}`;
                    const fullLabel = `${name} · ${parentName}`;
                    const boundsLayer = L.geoJSON(feature);
                    counts[parentCode] += 1;
                    districtFeaturesByCode.set(code, feature);
                    districtBoundsByCode.set(code, boundsLayer.getBounds());
                    const fill = L.geoJSON(feature, {
                        pane: 'districtFillPane',
                        interactive: false,
                        style: districtStyle(parentCode, index)
                    });
                    layerGroups.adminDistricts.addLayer(fill);
                    addBoundaryLines(layerGroups.adminDistricts, feature, {
                        pane: 'districtOutlinePane',
                        color: parentCode === '96.71' ? '#88769f' : '#829269',
                        weight: 0.9,
                        opacity: 0.9
                    }, createBoundaryPopup(name, parentName, code, 'Batas distrik BIG'));
                    const districtLabel = addAdminLabel(layerGroups.adminDistricts, properties.label_point, properties.WADMKC, 'admin-district-label');
                    districtLabelsByCode.set(code, districtLabel);

                    const option = document.createElement('option');
                    option.value = `district:${code}`;
                    option.textContent = fullLabel;
                    regionFilter.querySelector('#district-filter-options').appendChild(option);
                });
                updateDistrictLayerVisibility();
                setAdminStatus(districtStatus, `${districtFeaturesByCode.size} distrik BIG tersedia (${counts['96.01']} Kabupaten Sorong, ${counts['96.71']} Kota Sorong); batas tampil mulai zoom ${districtMinZoom}.`, false);
            })
            .catch(error => {
                console.error('Gagal memuat batas distrik BIG:', error);
                setAdminStatus(districtStatus, 'Batas administrasi distrik belum tersedia.', true);
                districtLayerCheckbox.disabled = true;
                const option = document.createElement('option');
                option.disabled = true;
                option.textContent = 'Batas distrik belum tersedia';
                regionFilter.querySelector('#district-filter-options').appendChild(option);
            });
    }

    function loadDistrictPopulations() {
        return loadJsonWithFallback('data/populasi-distrik.json', 'populasi')
            .then(data => {
                if (!data || !Array.isArray(data.districts)) return;
                worldPopMeta = data;
                data.districts.forEach(item => {
                    popByDistrictCode.set(String(item.district_code), Number(item.pop_est) || 0);
                });
            })
            .catch(error => {
                console.warn('Data populasi WorldPop per distrik tidak tersedia:', error);
            });
    }

    Promise.all([loadParentBoundaries(), loadDistrictBoundaries(), loadDistrictPopulations()]).then(() => {
        // Perbarui popup distrik dengan estimasi penduduk WorldPop jika tersedia
        if (popByDistrictCode.size > 0) {
            districtFeaturesByCode.forEach((feature, code) => {
                const pop = popByDistrictCode.get(code);
                if (pop != null && districtLabelsByCode.has(code)) {
                    const label = districtLabelsByCode.get(code);
                    const props = feature.properties;
                    label.bindTooltip(`Distrik ${props.WADMKC} · Est. ${pop.toLocaleString('id-ID')} jiwa (WorldPop)`);
                }
            });
            if (!isDailyMode) renderAllLayers();
        }
        loadDailyHotspots();
        loadOsmFacilities();
    });
    map.on('zoomend', updateDistrictLayerVisibility);

    // 3. FUNGSI PEMODELAN DISPERSI ASAP (GAUSSIAN PLUME SEDERHANA)
    // Menghitung poligon elips memanjang searah vektor angin dari titik sumber api
    function generatePlumePolygon(lat, lng, distanceKm, spreadKm, bearingDeg) {
        const points = [];
        const radBearing = (bearingDeg * Math.PI) / 180;
        const steps = 36;

        // Konversi km ke derajat sekitar lintang Sorong (-1 deg)
        const kmPerDegLat = 110.574;
        const kmPerDegLng = 111.320 * Math.cos((lat * Math.PI) / 180);

        for (let i = 0; i <= steps; i++) {
            const angle = (i / steps) * 2 * Math.PI;
            // Bentuk teardrop / plume memanjang ke arah downwind
            const along = (Math.cos(angle) + 1) * 0.5 * distanceKm; 
            // Lebar plume membesar seiring jarak downwind
            const widthFactor = Math.pow(along / distanceKm, 0.65);
            const cross = Math.sin(angle) * spreadKm * (0.25 + 0.75 * widthFactor);

            // Rotasi koordinat lokal ke arah angin (bearingDeg: 0 = Utara/+Lat, 90 = Timur/+Lng)
            const dNorth = along * Math.cos(radBearing) - cross * Math.sin(radBearing);
            const dEast = along * Math.sin(radBearing) + cross * Math.cos(radBearing);

            const pLat = lat + (dNorth / kmPerDegLat);
            const pLng = lng + (dEast / kmPerDegLng);
            points.push([pLat, pLng]);
        }
        return points;
    }

    // Helper Jarak Haversine (km)
    function getDistanceKm(lat1, lon1, lat2, lon2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon/2) * Math.sin(dLon/2);
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    }

    function plumeContributionAtPoint(lat, lng, sources, state = simState, progress = 1) {
        let total = 0;
        const radWind = (state.windDir * Math.PI) / 180;
        const frontFrac = Math.max(0.16, Math.min(1, progress));

        sources.forEach(hs => {
            const frpValue = optionalNumber(hs.frp);
            const frp = frpValue == null ? 1 : frpValue;
            const dist = getDistanceKm(hs.lat, hs.lng, lat, lng);
            if (dist < 0.5) {
                total += frp * state.frpMult * 4.5;
                return;
            }

            // Hitung sudut dari hotspot ke target
            const dLat = (lat - hs.lat) * 110.574;
            const dLng = (lng - hs.lng) * 111.320 * Math.cos((hs.lat * Math.PI) / 180);

            // Proyeksi searah angin (downwind) dan tegak lurus angin (crosswind)
            const downwind = dLat * Math.cos(radWind) + dLng * Math.sin(radWind);
            const crosswind = Math.abs(-dLat * Math.sin(radWind) + dLng * Math.cos(radWind));

            const maxReach = (8 + state.windSpeed * 2.4) * frontFrac; // Jangkauan sesuai perkembangan waktu
            if (downwind > -1 && downwind <= maxReach) {
                const effectiveDownwind = Math.max(0.5, downwind);
                const sigmaY = 1.2 + effectiveDownwind * (0.28 - state.windSpeed * 0.008);

                // Persamaan Gaussian Plume 2D terkalibrasi
                const emission = (frp * state.frpMult) * 16;
                const decay = Math.exp(-0.07 * effectiveDownwind);
                const crossFactor = Math.exp(-(crosswind * crosswind) / (2 * sigmaY * sigmaY));

                const contribution = (emission / (state.windSpeed * 0.6 + 1.5)) * decay * crossFactor;
                total += contribution;
            }
        });

        return total;
    }

    const SmokeCanvasLayer = L.Layer.extend({
        initialize: function (options) {
            L.setOptions(this, options);
            this._sources = [];
            this._progress = 1;
            this._sourceScale = smokeSourceScale;
            this._state = { windDir: 315, windSpeed: 6.5, frpMult: 1, plumeOpacity: 0.65 };
            this._offCanvas = document.createElement('canvas');
            this._offCanvas.width = 240;
            this._offCanvas.height = 200;
            this._offCtx = this._offCanvas.getContext('2d');
            this._offImage = this._offCtx.createImageData(240, 200);
            this._dirty = true;
            this._lastKey = '';
            this._rafId = null;
            this._puffs = [];
            this._detClock = null;
        },

        setDeterministicClock: function (clockVal) {
            this._detClock = clockVal;
        },

        onAdd: function (map) {
            this._map = map;
            this._canvas = L.DomUtil.create('canvas', 'leaflet-layer smoke-canvas-layer');
            this._canvas.style.pointerEvents = 'none';
            this._canvas.style.position = 'absolute';
            this._ctx = this._canvas.getContext('2d');
            const pane = map.getPane(this.options.pane || 'overlayPane');
            pane.appendChild(this._canvas);
            map.on('move zoom viewreset resize', this._reset, this);
            this._reset();
            this._startLoop();
        },

        onRemove: function (map) {
            this._stopLoop();
            map.off('move zoom viewreset resize', this._reset, this);
            if (this._canvas && this._canvas.parentNode) {
                this._canvas.parentNode.removeChild(this._canvas);
            }
            this._canvas = null;
            this._map = null;
        },

        _reset: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            if (this._canvas.width !== size.x || this._canvas.height !== size.y) {
                this._canvas.width = size.x;
                this._canvas.height = size.y;
            }
        },

        updateSmoke: function (sources, progress, sourceScale, renderState) {
            this._sources = sources || [];
            this._progress = Math.max(0, Math.min(1, progress));
            this._sourceScale = sourceScale || smokeSourceScale;
            this._state = {
                windDir: renderState.windDir,
                windSpeed: renderState.windSpeed,
                frpMult: renderState.frpMult,
                plumeOpacity: renderState.plumeOpacity
            };
            const qProg = Math.round(this._progress * 60);
            const sig = `${this._sources.length}|${this._state.windDir}|${this._state.windSpeed}|${this._state.frpMult}|${this._state.plumeOpacity.toFixed(2)}|${qProg}|${this._sourceScale}`;
            if (sig !== this._lastKey) {
                this._lastKey = sig;
                this._dirty = true;
            }
            if (this._puffs.length === 0 && this._sources.length > 0) {
                this._initPuffs();
            } else if (this._sources.length === 0) {
                this._puffs = [];
            }
        },

        _initPuffs: function () {
            this._puffs = [];
            const maxPuffsPerSource = this._sources.length > 25 ? 4 : (this._sources.length > 8 ? 7 : 12);
            this._sources.forEach((src, sIdx) => {
                for (let i = 0; i < maxPuffsPerSource; i++) {
                    this._puffs.push({
                        srcIdx: sIdx,
                        age: (i / maxPuffsPerSource) + ((sIdx * 0.37) % 1) * 0.15,
                        phase: (sIdx * 1.9 + i * 2.3) % (Math.PI * 2),
                        jitter: ((sIdx * 7 + i * 13) % 11) / 11 - 0.5
                    });
                }
            });
        },

        _rebuildField: function () {
            this._dirty = false;
            const width = 240;
            const height = 200;
            const data = this._offImage.data;
            data.fill(0);
            if (!this._sources.length) {
                this._offCtx.putImageData(this._offImage, 0, 0);
                return;
            }

            const north = smokeBounds.getNorth();
            const south = smokeBounds.getSouth();
            const east = smokeBounds.getEast();
            const west = smokeBounds.getWest();
            const windRadians = this._state.windDir * Math.PI / 180;
            const windNorth = Math.cos(windRadians);
            const windEast = Math.sin(windRadians);
            const boundsHeight = north - south;
            const boundsWidth = east - west;
            const speed = Math.max(0.5, this._state.windSpeed);
            const sourcePlans = this._sources.map(source => {
                const frpValue = optionalNumber(source.frp);
                return {
                    lat: source.lat,
                    lng: source.lng,
                    lngScale: 111.32 * Math.cos(source.lat * Math.PI / 180),
                    strength: ((frpValue == null ? 1 : frpValue) * this._state.frpMult) / this._sourceScale,
                    maxReach: 9 + speed * 2.8,
                    speed
                };
            });
            const palette = [
                { stop: 0.035, color: [255, 242, 168] },
                { stop: 0.24, color: [247, 151, 66] },
                { stop: 0.62, color: [225, 69, 45] },
                { stop: 1, color: [127, 29, 29] }
            ];
            const fixedIntensityScale = 1.35;
            const frontProgress = this._progress;

            for (let y = 0; y < height; y++) {
                const lat = north - (y + 0.5) / height * boundsHeight;
                for (let x = 0; x < width; x++) {
                    const lng = west + (x + 0.5) / width * boundsWidth;
                    let total = 0;
                    for (let s = 0; s < sourcePlans.length; s++) {
                        const source = sourcePlans[s];
                        const dNorth = (lat - source.lat) * 110.574;
                        const dEast = (lng - source.lng) * source.lngScale;
                        const distanceSquared = dNorth * dNorth + dEast * dEast;
                        const downwind = dNorth * windNorth + dEast * windEast;
                        const crosswind = Math.abs(-dNorth * windEast + dEast * windNorth);

                        if (distanceSquared < 0.7 * 0.7) {
                            total += source.strength * 0.7 * Math.exp(-distanceSquared / 2.4);
                        }
                        if (downwind <= 0.3) continue;

                        const frontDistance = source.maxReach * frontProgress;
                        const fadeDistance = Math.max(1.6, source.maxReach * 0.07);
                        if (downwind > frontDistance + fadeDistance) continue;

                        const sigma = 2.6 + downwind * 0.18 + source.speed * 0.1;
                        const crosswindFactor = Math.exp(-(crosswind * crosswind) / (2 * sigma * sigma));
                        const frontPosition = Math.max(0, Math.min(1,
                            (downwind - (frontDistance - fadeDistance)) / (2 * fadeDistance)));
                        const smoothFront = frontPosition * frontPosition * (3 - 2 * frontPosition);
                        const decay = Math.exp(-downwind / (source.maxReach * 0.82));
                        total += source.strength * decay * crosswindFactor * (1 - smoothFront);
                    }

                    const intensity = Math.min(1, total / fixedIntensityScale);
                    if (intensity < 0.008) continue;

                    let lower = palette[0];
                    let upper = palette[palette.length - 1];
                    for (let p = 1; p < palette.length; p++) {
                        if (intensity <= palette[p].stop) {
                            lower = palette[p - 1];
                            upper = palette[p];
                            break;
                        }
                    }
                    const amount = Math.max(0, Math.min(1,
                        (intensity - lower.stop) / (upper.stop - lower.stop)));
                    const offset = (y * width + x) * 4;
                    for (let channel = 0; channel < 3; channel++) {
                        data[offset + channel] = Math.round(
                            lower.color[channel] + (upper.color[channel] - lower.color[channel]) * amount
                        );
                    }
                    const opacity = this._state.plumeOpacity * (0.22 + 0.66 * Math.pow(intensity, 0.48));
                    data[offset + 3] = Math.round(Math.min(0.88, opacity) * 255);
                }
            }
            this._offCtx.putImageData(this._offImage, 0, 0);
        },

        _startLoop: function () {
            if (this._rafId !== null) return;
            let lastTime = performance.now();
            const step = (now) => {
                if (!this._map || !this._canvas) {
                    this._rafId = null;
                    return;
                }
                const dt = Math.min(0.1, (now - lastTime) / 1000);
                lastTime = now;
                this._draw(now / 1000, dt);
                this._rafId = requestAnimationFrame(step);
            };
            this._rafId = requestAnimationFrame(step);
        },

        _stopLoop: function () {
            if (this._rafId !== null) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
        },

        _draw: function (tSec, dt) {
            const ctx = this._ctx;
            const canvas = this._canvas;
            if (!ctx || !canvas) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            if (!this._sources.length) return;

            if (this._dirty) this._rebuildField();

            const nw = this._map.latLngToContainerPoint(smokeBounds.getNorthWest());
            const se = this._map.latLngToContainerPoint(smokeBounds.getSouthEast());
            const drawW = se.x - nw.x;
            const drawH = se.y - nw.y;

            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.filter = 'blur(3px)';
            ctx.drawImage(this._offCanvas, nw.x, nw.y, drawW, drawH);
            ctx.restore();

            // Animasi kepulan asap & turbulensi angin real-time (60fps)
            const speed = Math.max(0.5, this._state.windSpeed);
            const maxReach = (9 + speed * 2.8) * Math.max(0.18, this._progress);
            const windRad = this._state.windDir * Math.PI / 180;
            const windNorth = Math.cos(windRad);
            const windEast = Math.sin(windRad);
            const advectRate = 0.085 + speed * 0.015;
            const zoomScale = Math.pow(2, this._map.getZoom() - 10);

            if (!this._puffs.length) this._initPuffs();

            ctx.save();
            const isDet = this._detClock != null;
            for (let i = 0; i < this._puffs.length; i++) {
                const puff = this._puffs[i];
                const src = this._sources[puff.srcIdx];
                if (!src) continue;
                if (isDet) {
                    const baseOff = ((puff.srcIdx * 0.37 + (i % 12) / 12) % 1);
                    puff.age = (this._detClock * (0.11 + speed * 0.012) + baseOff) % 1;
                } else {
                    puff.age = (puff.age + dt * advectRate) % 1;
                }

                const distKm = puff.age * maxReach;
                const phaseT = isDet ? this._detClock * 0.85 : tSec * 1.8;
                const curlKm = Math.sin(phaseT + puff.phase + puff.age * 4.5) * (0.45 + puff.age * 1.4)
                    + puff.jitter * (0.6 + puff.age * 2.1);
                const dNorth = distKm * windNorth - curlKm * windEast;
                const dEast = distKm * windEast + curlKm * windNorth;
                const pLat = src.lat + dNorth / 110.574;
                const pLng = src.lng + dEast / (111.32 * Math.cos(src.lat * Math.PI / 180));
                const pt = this._map.latLngToContainerPoint([pLat, pLng]);

                if (pt.x < -80 || pt.y < -80 || pt.x > canvas.width + 80 || pt.y > canvas.height + 80) continue;

                const frpVal = optionalNumber(src.frp);
                const strength = Math.min(1.5, Math.max(0.45, ((frpVal == null ? 45 : frpVal) * this._state.frpMult) / 55));
                const radiusPx = Math.max(8, (10 + puff.age * 34 * strength) * Math.min(2.2, Math.max(0.5, zoomScale)));
                const alpha = this._state.plumeOpacity * 0.28 * Math.sin(puff.age * Math.PI) * (1 - puff.age * 0.45);
                if (alpha <= 0.01) continue;

                const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radiusPx);
                const rCol = puff.age < 0.35 ? 249 : 225;
                const gCol = puff.age < 0.35 ? 168 : 115;
                const bCol = puff.age < 0.35 ? 84 : 78;
                grad.addColorStop(0, `rgba(${rCol}, ${gCol}, ${bCol}, ${alpha.toFixed(3)})`);
                grad.addColorStop(0.55, `rgba(190, 82, 58, ${(alpha * 0.45).toFixed(3)})`);
                grad.addColorStop(1, 'rgba(127, 29, 29, 0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radiusPx, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
    });

    function renderSmokeOverlay(group, sources, progress, sourceScale, pane, overlay, renderState = simState) {
        if (!sources.length) {
            if (overlay && group.hasLayer(overlay)) group.removeLayer(overlay);
            return null;
        }
        let layer = overlay;
        if (!layer || !group.hasLayer(layer)) {
            layer = new SmokeCanvasLayer({ pane });
            layer.addTo(group);
        }
        layer.updateSmoke(sources, progress, sourceScale, renderState);
        return layer;
    }

    function renderAnimatedSmokeFrame(group, sources, progress, pane, overlay, renderState = simState) {
        return renderSmokeOverlay(group, sources, progress, smokeSourceScale, pane, overlay, renderState);
    }

    function renderDailySmokeFrame(progress) {
        dailyPlumeProgress = Math.max(0, Math.min(1, progress));
        if (!isDailyMode || dailySmokeMethod.value !== 'simulation' || !dailySmokeVisible ||
            !dailySmokeSources.length || !dailySmokeState || !map.hasLayer(layerGroups.dailySmoke)) {
            return;
        }
        dailySmokeOverlay = renderAnimatedSmokeFrame(
            layerGroups.dailySmoke,
            dailySmokeSources,
            dailyPlumeProgress,
            'dailySmokePane',
            dailySmokeOverlay,
            dailySmokeState
        );
    }

    function markDailyDateReady(requestId) {
        if (requestId !== dailyModelRequestId || !isDailyMode) return;
        dailyDateReady = true;
        if (dailyTimer !== null) {
            dailyPlaybackElapsed = 0;
            dailyPlaybackStartedAt = performance.now();
            renderDailySmokeFrame(0);
        }
    }

    // Estimasi Konsentrasi PM2.5 ilustratif untuk skenario manual.
    function estimatePM25AtPoint(lat, lng, sources = getActiveDraftHotspots(), state = simState, progress = 1) {
        return Math.min(480, Math.round(12 + plumeContributionAtPoint(lat, lng, sources, state, progress)));
    }

    function getAirQualityCategory(pm) {
        if (pm > 250) return { label: 'BERBAHAYA', color: '#ef4444', badge: 'bg-red-950 text-red-300 border-red-700' };
        if (pm > 150) return { label: 'SANGAT TIDAK SEHAT', color: '#f87171', badge: 'bg-red-900/60 text-red-200 border-red-500' };
        if (pm > 55)  return { label: 'TIDAK SEHAT', color: '#fb923c', badge: 'bg-orange-900/60 text-orange-200 border-orange-500' };
        if (pm > 15)  return { label: 'SEDANG', color: '#facc15', badge: 'bg-yellow-900/50 text-yellow-200 border-yellow-500' };
        return { label: 'BAIK', color: '#4ade80', badge: 'bg-emerald-900/50 text-emerald-200 border-emerald-500' };
    }

    // 4. RENDER SEMUA LAYER PETA
    let currentPlumeGeoJSON = { type: "FeatureCollection", features: [] };

    function renderAllLayers(useSaved = false) {
        const useSavedScenario = Boolean(useSaved && savedScenario);
        const activeSources = useSavedScenario ? savedScenario.hotspots : getActiveDraftHotspots();
        const activeState = useSavedScenario
            ? {
                windDir: savedScenario.windDir,
                windSpeed: savedScenario.windSpeed,
                frpMult: savedScenario.frpMult,
                plumeOpacity: simState.plumeOpacity
            }
            : simState;
        const activeProgress = useSavedScenario ? manualPlumeProgress : 1;

        // Bersihkan layer dinamis
        layerGroups.burned.clearLayers();
        layerGroups.aod.clearLayers();
        if (!activeSources.length) {
            layerGroups.plume.clearLayers();
            manualSmokeOverlay = null;
        }
        layerGroups.wind.clearLayers();
        layerGroups.hotspots.clearLayers();
        layerGroups.facilities.clearLayers();

        currentPlumeGeoJSON.features = [];

        // A. Hitung estimasi paparan distrik (gunakan 39 distrik BIG + WorldPop jika tersedia).
        let totalExposedPop = 0;
        const districtPMList = [];

        if (popByDistrictCode.size > 0 && districtFeaturesByCode.size > 0) {
            districtFeaturesByCode.forEach((feature, code) => {
                const props = feature.properties;
                const pt = props.label_point;
                const peakPM = estimatePM25AtPoint(pt[0], pt[1], activeSources, activeState, activeProgress);
                const pop = popByDistrictCode.get(code) || 0;
                let exposedRatio = 0;
                if (peakPM > 150) exposedRatio = 0.65;
                else if (peakPM > 55) exposedRatio = 0.30;
                else if (peakPM > 45) exposedRatio = 0.12;
                totalExposedPop += Math.round(pop * exposedRatio);
                districtPMList.push({
                    name: `${props.WADMKC}`,
                    pm: peakPM
                });
            });
            districtPMList.sort((a, b) => b.pm - a.pm);
        } else {
            districtsData.forEach(dist => {
                const pmCenter = estimatePM25AtPoint(dist.center[0], dist.center[1], activeSources, activeState, activeProgress);
                const pmCorner = estimatePM25AtPoint(dist.coords[0][0], dist.coords[0][1], activeSources, activeState, activeProgress);
                const peakPM = Math.max(pmCenter, pmCorner);
                const avgPM = Math.round((pmCenter + pmCorner) / 2);

                districtPMList.push({ name: dist.name, pm: peakPM });

                let exposedRatio = 0;
                if (peakPM > 150) exposedRatio = 0.65;
                else if (peakPM > 55) exposedRatio = 0.30;
                else if (avgPM > 45) exposedRatio = 0.12;

                const exposedCount = Math.round(dist.pop * exposedRatio);
                totalExposedPop += exposedCount;
            });
        }

        // B. Siapkan geometri ilustratif untuk unduhan; peta memakai satu hamparan raster.
        const baseLength = (7 + activeState.windSpeed * 2.2) * Math.max(0.16, activeProgress);
        const baseSpread = Math.max(1.8, 5.2 - activeState.windSpeed * 0.2);

        const plumeTiers = [
            { scaleL: 1.00, scaleW: 1.00, color: '#eab308', label: 'Sedang (15-55 µg/m³)', pmVal: 42, opMult: 0.55 },
            { scaleL: 0.72, scaleW: 0.72, color: '#f97316', label: 'Tidak Sehat (55-150 µg/m³)', pmVal: 115, opMult: 0.75 },
            { scaleL: 0.44, scaleW: 0.45, color: '#dc2626', label: 'Sangat Tidak Sehat (150-250 µg/m³)', pmVal: 195, opMult: 0.90 },
            { scaleL: 0.22, scaleW: 0.24, color: '#7f1d1d', label: 'Berbahaya (>250 µg/m³)', pmVal: 310, opMult: 1.0 }
        ];

        // Batas Area Kajian AOD (MODIS MAIAC MCD19A2.061 · 1 km)
        if (aoiBounds) {
            L.rectangle(aoiBounds.pad(0.15), {
                color: '#a855f7',
                weight: 1.5,
                dashArray: '5,5',
                fillColor: '#9333ea',
                fillOpacity: 0.07
            }).addTo(layerGroups.aod).bindPopup(`
                <div class="text-xs space-y-1 max-w-[240px]">
                    <b class="text-purple-300">Batas Area Kajian AOD (MODIS MAIAC)</b><br>
                    <div>Produk rujukan: <b>MCD19A2.061</b> (0,55 µm, 1 km harian)</div>
                    <div>Status layer: Hanya menampilkan kotak batas area kajian; piksel raster AOD tidak dimuat pada layer ini. AOD menggambarkan aerosol dalam kolom udara, bukan zona paparan HYSPLIT.</div>
                </div>
            `);
        }

        activeSources.forEach(hs => {
            const frpFactor = (hs.frp / 55) * activeState.frpMult;
            const len = baseLength * Math.min(1.6, Math.max(0.6, frpFactor));
            const spr = baseSpread * Math.min(1.4, Math.max(0.7, frpFactor));

            // Area Terbakar (Burned Area polygon kecil di sekitar hotspot)
            const burnedRadius = 0.006 * Math.sqrt(frpFactor);
            L.circle([hs.lat, hs.lng], {
                radius: burnedRadius * 111000,
                color: '#b45309',
                weight: 1,
                fillColor: '#451a03',
                fillOpacity: 0.65
            }).addTo(layerGroups.burned).bindPopup(`
                <div class="text-xs">
                    <b class="text-amber-400">Bekas Area Terbakar (MCD64A1)</b><br>
                    Sumber: ${hs.id} • Tutupan: ${hs.land}
                </div>
            `);

            // Render Plume Tiers
            plumeTiers.forEach(tier => {
                const polyCoords = generatePlumePolygon(
                    hs.lat, hs.lng,
                    len * tier.scaleL,
                    spr * tier.scaleW,
                    simState.windDir
                );

                const adjustedPM = Math.round(tier.pmVal * activeState.frpMult);

                // Simpan ke GeoJSON untuk fitur Unduh
                currentPlumeGeoJSON.features.push({
                    type: "Feature",
                    properties: {
                        source_id: hs.id,
                        zone: tier.label,
                        status: "skenario_ilustratif",
                        visualisasi: "poligon ilustratif untuk unduhan; bukan keluaran raster model",
                        nilai_pm25_skenario: adjustedPM,
                        wind_direction_deg: activeState.windDir,
                        wind_direction_reference: "bearing tujuan asap; 0=utara, 90=timur",
                        wind_speed_ms: activeState.windSpeed,
                        frp_mw: hs.frp
                    },
                    geometry: {
                        type: "Polygon",
                        coordinates: [polyCoords.map(c => [c[1], c[0]])]
                    }
                });
            });

            // C. Render Titik Api (Hotspot Marker)
            const fireIcon = L.divIcon({
                className: 'custom-fire-icon',
                html: `<div class="w-4 h-4 fire-marker-icon flex items-center justify-center"><i class="fas fa-fire text-[8px] text-white"></i></div>`,
                iconSize: [16, 16],
                iconAnchor: [8, 8]
            });

            L.marker([hs.lat, hs.lng], { icon: fireIcon })
                .addTo(layerGroups.hotspots)
                .bindPopup(`
                    <div class="text-xs space-y-1 min-w-[190px]">
                        <div class="flex items-center justify-between">
                            <span class="font-bold text-red-400"><i class="fas fa-fire"></i> Titik Api ${hs.id}</span>
                            <span class="px-1.5 py-0.5 bg-red-950 text-red-300 rounded text-[10px]">${hs.conf}</span>
                        </div>
                        <div>Koordinat: <b>${hs.lat.toFixed(4)}, ${hs.lng.toFixed(4)}</b></div>
                        <div>FRP: <b>${(hs.frp * activeState.frpMult).toFixed(1)} MW</b></div>
                        <div>Tutupan: ${hs.land}</div>
                    </div>
                `);
        });

        manualSmokeOverlay = renderAnimatedSmokeFrame(
            layerGroups.plume, activeSources, activeProgress, 'overlayPane', manualSmokeOverlay, activeState
        );
        if (manualSmokeOverlay && typeof manualSmokeOverlay.setDeterministicClock === 'function') {
            manualSmokeOverlay.setDeterministicClock(useSavedScenario ? scenarioTimeStep : null);
        }

        // D. Render aliran angin skenario pada layer angin
        if (manualWindStreamLayer && layerGroups.wind.hasLayer(manualWindStreamLayer)) {
            manualWindStreamLayer.setWind(activeState.windDir, activeState.windSpeed, 'Angin skenario');
        } else {
            layerGroups.wind.clearLayers();
            manualWindStreamLayer = new WindStreamCanvasLayer(
                activeState.windDir,
                activeState.windSpeed,
                'Angin skenario',
                { pane: 'dailyWindPane' }
            ).addTo(layerGroups.wind);
        }

        // E. Render Objek Vital & Hitung Dampak Fasilitas
        let affectedHealth = 0;
        let totalHealth = 0;
        let affectedSchools = 0;
        let airportPM = 15;
        const vitalListEl = document.getElementById('vital-list');
        vitalListEl.innerHTML = '';

        vitalFacilities.forEach(fac => {
            const pm = estimatePM25AtPoint(fac.lat, fac.lng, activeSources, activeState, activeProgress);
            const cat = getAirQualityCategory(pm);
            const isAffected = pm > 55;

            if (fac.type === 'health') {
                totalHealth++;
                if (isAffected) affectedHealth++;
            }
            if (fac.type === 'school' && isAffected) {
                affectedSchools += (fac.count || 1);
            }
            if (fac.type === 'airport') {
                airportPM = pm;
            }

            const badgeColor = isAffected ? 'bg-red-600 border-yellow-300' : 'bg-slate-800 border-teal-400';
            const facIcon = L.divIcon({
                className: 'fac-marker',
                html: `<div class="w-6 h-6 rounded-full ${badgeColor} border-2 text-white flex items-center justify-center shadow-md text-[10px]">
                        <i class="fas ${fac.icon}"></i>
                       </div>`,
                iconSize: [24, 24],
                iconAnchor: [12, 12]
            });

            L.marker([fac.lat, fac.lng], { icon: facIcon })
                .addTo(layerGroups.facilities)
                .bindPopup(`
                    <div class="text-xs space-y-1 min-w-[200px]">
                        <div class="text-[10px] text-slate-400">${fac.district}</div>
                        <div class="font-bold text-white">${fac.name}</div>
                        <div class="flex justify-between pt-1 border-t border-slate-700">
                            <span>Konsentrasi PM2.5:</span>
                            <b style="color:${cat.color}">${pm} µg/m³</b>
                        </div>
                        <div class="text-center py-1 rounded border text-[10px] font-bold ${cat.badge}">${cat.label}</div>
                    </div>
                `);

            // Tambah ke daftar sidebar kanan
            vitalListEl.innerHTML += `
                <div class="flex items-center justify-between p-2 rounded-lg bg-slate-900/80 border border-slate-800">
                    <div class="flex items-center gap-2 overflow-hidden">
                        <i class="fas ${fac.icon} text-slate-400 text-[11px] shrink-0"></i>
                        <div class="truncate">
                            <div class="text-slate-200 font-medium truncate">${fac.name}</div>
                            <div class="text-[10px] text-slate-500">${fac.district}</div>
                        </div>
                    </div>
                    <span class="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ml-2 ${cat.badge}">
                        ${pm} µg
                    </span>
                </div>
            `;
        });

        // 5. UPDATE KPI CARDS & CHART
        document.getElementById('kpi-pop').textContent = totalExposedPop.toLocaleString('id-ID');
        document.getElementById('kpi-health').innerHTML = `${affectedHealth} <span class="text-xs font-normal text-slate-400">/ ${totalHealth} Unit</span>`;
        document.getElementById('kpi-school').innerHTML = `${affectedSchools} <span class="text-xs font-normal text-slate-400">Sekolah</span>`;

        // Status Visibilitas Bandara DEO berdasarkan rumus empiris PM2.5 -> Visibility (km)
        const estVisKm = Math.max(0.6, (260 / Math.max(25, airportPM))).toFixed(1);
        const airportEl = document.getElementById('kpi-airport');
        if (airportPM > 150) {
            airportEl.textContent = `TERGANGGU (${estVisKm} km)`;
            airportEl.className = 'text-sm font-bold text-red-400 mt-0.5';
        } else if (airportPM > 55) {
            airportEl.textContent = `WASPADA (${estVisKm} km)`;
            airportEl.className = 'text-sm font-bold text-amber-400 mt-0.5';
        } else {
            airportEl.textContent = `NORMAL (> 8 km)`;
            airportEl.className = 'text-sm font-bold text-emerald-400 mt-0.5';
        }
        document.getElementById('kpi-airport-pm').textContent = `PM2.5: ${airportPM} µg/m³`;

        updateDistrictChart(districtPMList.slice(0, 8));
    }

    // 6. INISIALISASI CHART.JS
    const ctx = document.getElementById('districtChart').getContext('2d');
    const districtChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: [],
            datasets: [{
                label: 'PM2.5 (µg/m³)',
                data: [],
                backgroundColor: [],
                borderRadius: 6,
                barThickness: 18
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    max: 350,
                    grid: { color: '#1e293b' },
                    ticks: { color: '#94a3b8', font: { size: 10 } }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#cbd5e1', font: { size: 9 } }
                }
            }
        }
    });

    function updateDistrictChart(list) {
        districtChart.data.labels = list.map(d => d.name.replace('Distrik ', ''));
        districtChart.data.datasets[0].data = list.map(d => d.pm);
        districtChart.data.datasets[0].backgroundColor = list.map(d => {
            if (d.pm > 250) return '#991b1b';
            if (d.pm > 150) return '#dc2626';
            if (d.pm > 55) return '#f97316';
            return '#eab308';
        });
        districtChart.update();
    }

    const monthNamesId = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const monthNamesShortId = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    function dailyDateLabel(index) {
        const date = new Date(`${dailyDates[index]}T00:00:00Z`);
        return `${date.getUTCDate()} ${monthNamesId[date.getUTCMonth()]} ${date.getUTCFullYear()} · Hari ${index + 1} dari 25`;
    }

    function dailyDateIndex(dateText) {
        return dailyDates.indexOf(dateText);
    }

    function normalizeAcquisitionTime(value) {
        const digits = String(value == null ? '' : value).trim().replace(':', '');
        if (!/^\d{1,4}$/.test(digits)) return null;
        const padded = digits.padStart(4, '0');
        const hour = Number(padded.slice(0, 2));
        const minute = Number(padded.slice(2, 4));
        if (hour > 23 || minute > 59) return null;
        return { hhmm: padded, hour, minute };
    }

    function acquisitionDateWit(dateText, timeValue) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || '').trim());
        const time = normalizeAcquisitionTime(timeValue);
        if (!match || !time) return null;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const utc = new Date(Date.UTC(year, month - 1, day, time.hour, time.minute));
        if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null;
        const wit = new Date(utc.getTime() + 9 * 60 * 60 * 1000);
        return { date: wit.toISOString().slice(0, 10), hhmm: time.hhmm };
    }

    function optionalNumber(value) {
        if (value == null || String(value).trim() === '') return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function pointInRing(lng, lat, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0];
            const yi = ring[i][1];
            const xj = ring[j][0];
            const yj = ring[j][1];
            const cross = (lng - xi) * (yj - yi) - (lat - yi) * (xj - xi);
            if (Math.abs(cross) < 1e-10 &&
                lng >= Math.min(xi, xj) - 1e-10 && lng <= Math.max(xi, xj) + 1e-10 &&
                lat >= Math.min(yi, yj) - 1e-10 && lat <= Math.max(yi, yj) + 1e-10) return true;
            if ((yi > lat) !== (yj > lat) &&
                lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    function pointInPolygonCoordinates(lng, lat, rings) {
        if (!rings.length || !pointInRing(lng, lat, rings[0])) return false;
        for (let i = 1; i < rings.length; i++) {
            if (pointInRing(lng, lat, rings[i])) return false;
        }
        return true;
    }

    function pointInGeometry(lng, lat, geometry) {
        if (!geometry) return false;
        if (geometry.type === 'Polygon') return pointInPolygonCoordinates(lng, lat, geometry.coordinates);
        if (geometry.type === 'MultiPolygon') {
            return geometry.coordinates.some(polygon => pointInPolygonCoordinates(lng, lat, polygon));
        }
        return false;
    }

    function classifyCoordinates(lat, lng) {
        for (const [parentCode, feature] of parentFeaturesByCode.entries()) {
            const bounds = parentBoundsByCode.get(parentCode);
            if ((!bounds || bounds.contains([lat, lng])) && pointInGeometry(lng, lat, feature.geometry)) {
                let districtCode = null;
                for (const [code, district] of districtFeaturesByCode.entries()) {
                    if (String(district.properties.KDPKAB) === parentCode &&
                        pointInGeometry(lng, lat, district.geometry)) {
                        districtCode = code;
                        break;
                    }
                }
                return { parentCode, districtCode };
            }
        }
        return null;
    }

    function dailyRecordKey(record) {
        const frpValue = optionalNumber(record.frp);
        const frp = frpValue == null ? '' : frpValue.toFixed(3);
        return [
            record.acqDateUtc,
            record.acqTimeUtc,
            Number(record.lat).toFixed(5),
            Number(record.lng).toFixed(5),
            String(record.satellite || '').toUpperCase(),
            String(record.instrument || '').toUpperCase(),
            frp,
            String(record.confidence || '').toLowerCase()
        ].join('|');
    }

    function addDailyRecord(record) {
        const key = dailyRecordKey(record);
        if (dailyRecordKeys.has(key)) return false;
        dailyRecordKeys.add(key);
        dailyRecords.push(record);
        return true;
    }

    function parentRegionName(code) {
        return code === '96.71' ? 'Kota Sorong' : code === '96.01' ? 'Kabupaten Sorong' : 'Di luar wilayah kajian';
    }

    function currentRegionLabel() {
        const value = regionFilter.value;
        if (value === 'all_download') return 'Seluruh area unduhan FIRMS';
        if (value === 'all') return 'Kota Sorong + Kabupaten Sorong';
        if (value === 'kota_sorong') return 'Kota Sorong';
        if (value === 'kabupaten_sorong') return 'Kabupaten Sorong';
        if (value.indexOf('district:') === 0) {
            const feature = districtFeaturesByCode.get(value.slice('district:'.length));
            if (feature) return `Distrik ${feature.properties.WADMKC} · ${parentRegionName(String(feature.properties.KDPKAB))}`;
        }
        return 'Seluruh area unduhan FIRMS';
    }

    function recordMatchesCurrentRegion(record) {
        const value = regionFilter.value;
        if (value === 'all_download') return true;
        if (value === 'all') return Boolean(record.parentCode);
        if (value === 'kota_sorong') return record.parentCode === '96.71';
        if (value === 'kabupaten_sorong') return record.parentCode === '96.01';
        if (value.indexOf('district:') === 0) return record.districtCode === value.slice('district:'.length);
        return false;
    }

    function recordsForDate(dateText) {
        return dailyRecords.filter(record => record.witDate === dateText);
    }

    function renderAllPeriodHotspots() {
        layerGroups.firmsHotspots.clearLayers();
        const visibleRecords = dailyRecords.filter(recordMatchesCurrentRegion);
        visibleRecords.forEach(record => {
            const marker = L.circleMarker([record.lat, record.lng], {
                renderer: firmsCanvasRenderer,
                pane: 'firmsHotspotPane',
                radius: 2.8,
                color: '#6b321d',
                weight: 0.65,
                fillColor: '#f5a45f',
                fillOpacity: 0.86
            });
            marker.bindPopup(makeDailyPopup(record), { maxWidth: 280 });
            layerGroups.firmsHotspots.addLayer(marker);
        });
        const periodLabel = appModeSelect.value === 'daily'
            ? dailyDates[dailyCurrentIndex]
            : 'Periode 21 Sep – 15 Okt 2026';
        document.getElementById('firms-summary-status').textContent =
            `${visibleRecords.length.toLocaleString('id-ID')} deteksi · ${periodLabel} · ${currentRegionLabel()}`;
        return visibleRecords;
    }

    function fitAllHotspotBounds(records) {
        const bounds = L.latLngBounds();
        records.forEach(record => bounds.extend([record.lat, record.lng]));
        if (aoiBounds) bounds.extend(aoiBounds);
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 9 });
    }

    function facilityMatchesCurrentRegion(properties) {
        const value = regionFilter.value;
        if (value === 'all_download' || value === 'all') return true;
        if (value === 'kota_sorong') return properties.parent_code === '96.71';
        if (value === 'kabupaten_sorong') return properties.parent_code === '96.01';
        if (value.indexOf('district:') === 0) return properties.district_code === value.slice('district:'.length);
        return false;
    }

    function districtMatchesCurrentRegion(code, feature) {
        const value = regionFilter.value;
        if (value === 'all_download' || value === 'all') return true;
        const props = (feature && feature.properties) || {};
        if (value === 'kota_sorong') return props.KDPKAB === '96.71';
        if (value === 'kabupaten_sorong') return props.KDPKAB === '96.01';
        if (value.indexOf('district:') === 0) return String(code) === value.slice('district:'.length);
        return false;
    }

    function getFacilityModelStatusText(feature) {
        if (!isDailyMode) {
            const pt = getFeatureRepresentativePoint(feature);
            if (!pt) return 'Data model tidak tersedia';
            const useSaved = Boolean(savedScenario) && scenarioSavedActive;
            const src = useSaved ? savedScenario.hotspots : getActiveDraftHotspots();
            if (!src.length) return 'Data model tidak tersedia';
            const st = useSaved ? savedScenario : simState;
            const pm = estimatePM25AtPoint(pt[0], pt[1], src, st, 1);
            return pm > 55
                ? `Status: Masuk zona model (PM2,5 ilustratif ~${pm} µg/m³)`
                : `Status: Di bawah ambang model (PM2,5 ilustratif ~${pm} µg/m³)`;
        }
        if (!lastExposureMeta || lastExposureMeta.available === false) {
            return 'Status: Data model tidak tersedia';
        }
        const pt = getFeatureRepresentativePoint(feature);
        if (!pt) return 'Status: Data model tidak tersedia';
        if (lastExposureMeta.isZeroValid) {
            return 'Status: Di bawah ambang model (hasil HYSPLIT bernilai nol)';
        }
        const score = dailyExposureSampler
            ? dailyExposureSampler(pt[0], pt[1])
            : (dailySmokeSources.length && dailySmokeState ? plumeContributionAtPoint(pt[0], pt[1], dailySmokeSources, dailySmokeState) : null);
        if (score === null) return 'Status: Data model tidak tersedia';
        const thr = dailyExposureSampler ? 15 : 45;
        return score > thr
            ? `Status: Masuk zona model (skor relatif ${Math.round(score)})`
            : `Status: Di bawah ambang model (skor relatif ${Math.round(score)})`;
    }

    function makeOsmFacilityPopup(feature) {
        return function () {
            const properties = feature.properties || {};
            const wrapper = document.createElement('div');
            wrapper.className = 'text-xs space-y-1 max-w-[260px]';
            const title = document.createElement('strong');
            title.textContent = properties.name || `${properties.category_label} · nama tidak tersedia`;
            wrapper.appendChild(title);
            const distFeat = districtFeaturesByCode.get(String(properties.district_code || ''));
            const distName = distFeat ? `Distrik ${distFeat.properties.WADMKC}` : `distrik ${properties.district_code}`;
            const idText = (properties.osm_ids && properties.osm_ids.length) ? `ID: ${properties.osm_ids[0]}` : 'ID: -';
            [
                `${properties.category_label} · ${properties.subcategory} · ${idText}`,
                `${properties.parent_name} · ${distName}`,
                getFacilityModelStatusText(feature)
            ].forEach((text, i) => {
                const row = document.createElement('div');
                if (i === 2) row.className = 'font-semibold text-amber-200 pt-0.5';
                row.textContent = text;
                wrapper.appendChild(row);
            });
            const note = document.createElement('div');
            note.className = 'text-[10px] text-slate-400 border-t border-slate-700/70 pt-1 mt-1 leading-snug';
            note.textContent = 'AOD menggambarkan aerosol dalam kolom udara, sedangkan status fasilitas ditentukan dari aturan zona HYSPLIT. Penetapan kategori kualitas udara memerlukan data PM2,5 dan periode rata-rata yang sesuai.';
            wrapper.appendChild(note);
            return wrapper;
        };
    }

    function getEnabledOsmCategories() {
        const set = new Set();
        document.querySelectorAll('.osm-cat-toggle').forEach(cb => {
            if (cb.checked) set.add(cb.dataset.osmCat);
        });
        return set;
    }

    function renderOsmFacilities(group) {
        group.clearLayers();
        const enabledCats = getEnabledOsmCategories();
        const visibleFeatures = osmFacilityFeatures.filter(feature =>
            facilityMatchesCurrentRegion(feature.properties || {}) &&
            enabledCats.has((feature.properties || {}).category)
        );
        if (visibleFeatures.length) {
            const colors = {
                school: '#d58a32',
                health: '#c04b5c',
                airport: '#3175ab',
                port: '#208277',
                settlement: '#817459'
            };
            const icons = {
                school: 'fa-school',
                health: 'fa-hospital',
                airport: 'fa-plane',
                port: 'fa-ship',
                settlement: 'fa-home'
            };
            const labels = {
                school: 'Pendidikan',
                health: 'Kesehatan',
                airport: 'Bandara',
                port: 'Pelabuhan',
                settlement: 'Permukiman'
            };
            const zOffsets = {
                airport: 900,
                port: 800,
                health: 700,
                school: 600,
                settlement: 200
            };
            const makeFacilityIcon = category => L.divIcon({
                className: 'osm-facility-icon',
                html: `<span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:${colors[category] || '#64748b'};border:2px solid #fef08a;color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.45);font-size:10px;"><i class="fas ${icons[category] || 'fa-map-marker-alt'}"></i></span>`,
                iconSize: [24, 24],
                iconAnchor: [12, 12]
            });
            // Gambar poligon di pane bawah & non-interaktif untuk poligon permukiman luas agar tidak menutupi klik ikon fasilitas
            const polyFeatures = visibleFeatures.filter(f => f.geometry && f.geometry.type !== 'Point');
            const pointFeatures = visibleFeatures.filter(f => f.geometry && f.geometry.type === 'Point');
            if (polyFeatures.length) {
                const polyLayer = L.geoJSON({ type: 'FeatureCollection', features: polyFeatures }, {
                    pane: 'districtOutlinePane',
                    interactive: false,
                    style: feature => ({
                        color: colors[feature.properties.category] || '#64748b',
                        weight: 1.4,
                        fillColor: colors[feature.properties.category] || '#64748b',
                        fillOpacity: feature.properties.category === 'settlement' ? 0.08 : 0.28
                    }),
                    onEachFeature: (feature, featureLayer) => {
                        if (typeof featureLayer.getBounds === 'function') {
                            const cat = feature.properties.category;
                            const center = featureLayer.getBounds().getCenter();
                            const centerMarker = L.marker(center, {
                                pane: 'verifiedFacilityPane',
                                zIndexOffset: zOffsets[cat] || 400,
                                icon: makeFacilityIcon(cat),
                                title: feature.properties.name || labels[cat] || 'Fasilitas'
                            });
                            centerMarker.bindPopup(makeOsmFacilityPopup(feature), { maxWidth: 300 });
                            group.addLayer(centerMarker);
                        }
                    }
                });
                group.addLayer(polyLayer);
            }
            if (pointFeatures.length) {
                const ptLayer = L.geoJSON({ type: 'FeatureCollection', features: pointFeatures }, {
                    pane: 'verifiedFacilityPane',
                    pointToLayer: (feature, latlng) => {
                        const cat = feature.properties.category;
                        return L.marker(latlng, {
                            pane: 'verifiedFacilityPane',
                            zIndexOffset: zOffsets[cat] || 400,
                            icon: makeFacilityIcon(cat),
                            title: feature.properties.name || labels[cat] || 'Fasilitas'
                        });
                    },
                    onEachFeature: (feature, featureLayer) =>
                        featureLayer.bindPopup(makeOsmFacilityPopup(feature), { maxWidth: 300 })
                });
                group.addLayer(ptLayer);
            }
        }
        return visibleFeatures;
    }

    function updateOsmFacilityLayers() {
        const group = isDailyMode ? layerGroups.dailyOsmFacilities : layerGroups.osmFacilities;
        const visibleFeatures = renderOsmFacilities(group);
        const counts = { school: 0, health: 0, airport: 0, port: 0, settlement: 0 };
        visibleFeatures.forEach(feature => {
            const category = feature.properties.category;
            if (Object.prototype.hasOwnProperty.call(counts, category)) counts[category]++;
        });
        const summary = `Fasilitas terpetakan: ${counts.school} pendidikan · ${counts.health} kesehatan · ${counts.airport} bandara · ${counts.port} pelabuhan · ${counts.settlement} permukiman (${currentRegionLabel()}).`;
        document.getElementById('osm-facility-status').textContent = summary;
        document.getElementById('daily-facility-status').textContent =
            `${summary} Fasilitas skenario manual tetap terpisah; nilai paparannya bukan hasil observasi harian.`;
        if (osmFacilitiesToggle.checked) map.addLayer(group);
        else map.removeLayer(group);
    }

    async function loadOsmFacilities() {
        const status = document.getElementById('osm-facility-status');
        try {
            const data = await loadJsonWithFallback('data/fasilitas-sorong.geojson', 'fasilitas');
            if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features) ||
                data.features.some(feature => {
                    const properties = feature.properties || {};
                    return !feature.geometry ||
                        !['Point', 'Polygon', 'MultiPolygon'].includes(feature.geometry.type) ||
                        !['school', 'health', 'airport', 'port', 'settlement'].includes(properties.category) ||
                        !['96.01', '96.71'].includes(properties.parent_code) ||
                        !properties.district_code || !Array.isArray(properties.osm_ids);
                })) {
                throw new Error('GeoJSON fasilitas memiliki skema atau fitur yang tidak valid.');
            }
            osmFacilityFeatures = data.features;
            updateOsmFacilityLayers();
            if (isDailyMode && dailySmokeSources.length && dailySmokeState) {
                updateDailyExposure(dailySmokeSources, dailySmokeState);
            }
        } catch (error) {
            console.error('Gagal memuat fasilitas:', error);
            status.textContent = `Data fasilitas berkoordinat belum tersedia: ${error.message}`;
            document.getElementById('daily-facility-status').textContent =
                'Data fasilitas belum tersedia; gunakan sumber fasilitas berkoordinat yang valid.';
        }
    }

    function validateDailyWindManifest(manifest) {
        if (!manifest || manifest.version !== 1 ||
            manifest.directionConvention !== 'smoke-toward' || !Array.isArray(manifest.records)) {
            throw new Error('struktur data angin atau konvensi arah tidak valid');
        }
        const dates = new Set();
        manifest.records.forEach(record => {
            if (!record || !dailyDates.includes(record.date) ||
                !Number.isFinite(record.directionTowardDeg) ||
                record.directionTowardDeg < 0 || record.directionTowardDeg >= 360 ||
                !Number.isFinite(record.speedMps) || record.speedMps <= 0 || record.speedMps > 100 ||
                typeof record.timeWit !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(record.timeWit) ||
                typeof record.source !== 'string' || !record.source.trim()) {
                throw new Error('setiap angin harian harus memiliki tanggal, waktu WIT, bearing asap, kecepatan m/s, dan sumber');
            }
            if (dates.has(record.date)) throw new Error(`data angin untuk ${record.date} duplikat`);
            dates.add(record.date);
        });
        return manifest;
    }

    function getDailyWindManifest() {
        if (!dailyWindManifestPromise) {
            dailyWindManifestPromise = loadJsonWithFallback('data/harian/wind.json', 'wind')
                .catch(error => {
                    if (String(error && error.message) === 'HTTP 404') {
                        return { version: 1, directionConvention: 'smoke-toward', records: [] };
                    }
                    throw error;
                })
                .then(validateDailyWindManifest);
        }
        return dailyWindManifestPromise;
    }

    let dailyWindStreamLayer = null;
    let manualWindStreamLayer = null;

    const WindStreamCanvasLayer = L.Layer.extend({
        initialize: function (towardDeg, speedMps, label, options) {
            L.setOptions(this, options);
            this._towardDeg = ((Number(towardDeg) || 0) % 360 + 360) % 360;
            this._speedMps = Math.max(0.2, Number(speedMps) || 1.5);
            this._label = label || 'Angin regional ERA5';
            this._particles = [];
            this._rafId = null;
            this._lastTs = 0;
        },
        setWind: function (towardDeg, speedMps, label) {
            this._towardDeg = ((Number(towardDeg) || 0) % 360 + 360) % 360;
            this._speedMps = Math.max(0.2, Number(speedMps) || 1.5);
            if (label) this._label = label;
            if (this._canvas) {
                this._canvas.dataset.towardDeg = String(Math.round(this._towardDeg));
                this._canvas.dataset.speedMps = this._speedMps.toFixed(2);
                this._canvas.dataset.windLabel = this._label;
            }
        },
        onAdd: function (map) {
            this._map = map;
            const canvas = L.DomUtil.create('canvas', 'leaflet-wind-stream-canvas');
            canvas.style.position = 'absolute';
            canvas.style.pointerEvents = 'none';
            canvas.dataset.towardDeg = String(Math.round(this._towardDeg));
            canvas.dataset.speedMps = this._speedMps.toFixed(2);
            canvas.dataset.windLabel = this._label;
            this._canvas = canvas;
            const pane = this.options.pane ? map.getPane(this.options.pane) : map.getPanes().overlayPane;
            pane.appendChild(canvas);
            map.on('moveend zoomend resize', this._reset, this);
            this._reset();
            this._seedParticles();
            this._lastTs = performance.now();
            this._loop(this._lastTs);
        },
        onRemove: function (map) {
            if (this._rafId !== null) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
            map.off('moveend zoomend resize', this._reset, this);
            if (this._canvas && this._canvas.parentNode) {
                this._canvas.parentNode.removeChild(this._canvas);
            }
            this._canvas = null;
            this._particles = [];
        },
        _reset: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            if (this._canvas.width !== Math.round(size.x * dpr) || this._canvas.height !== Math.round(size.y * dpr)) {
                this._canvas.width = Math.round(size.x * dpr);
                this._canvas.height = Math.round(size.y * dpr);
                this._canvas.style.width = `${size.x}px`;
                this._canvas.style.height = `${size.y}px`;
            }
            this._dpr = dpr;
        },
        _seedParticles: function () {
            if (!this._map) return;
            const b = this._map.getBounds().pad(0.08);
            const south = b.getSouth(), north = b.getNorth();
            const west = b.getWest(), east = b.getEast();
            const count = 88;
            this._particles = [];
            for (let i = 0; i < count; i++) {
                this._particles.push({
                    lat: south + Math.random() * (north - south),
                    lng: west + Math.random() * (east - west),
                    age: Math.random() * 4.5,
                    maxAge: 2.8 + Math.random() * 2.5
                });
            }
        },
        _loop: function (now) {
            if (!this._map || !this._canvas) return;
            const dt = Math.min(0.08, Math.max(0.001, (now - this._lastTs) / 1000));
            this._lastTs = now;
            this._draw(dt);
            this._rafId = requestAnimationFrame(ts => this._loop(ts));
        },
        _draw: function (dt) {
            const ctx = this._canvas.getContext('2d');
            const size = this._map.getSize();
            const dpr = this._dpr || 1;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, size.x, size.y);

            const bounds = this._map.getBounds();
            const padBounds = bounds.pad(0.10);
            const south = padBounds.getSouth(), north = padBounds.getNorth();
            const west = padBounds.getWest(), east = padBounds.getEast();
            const latSpan = Math.max(0.01, bounds.getNorth() - bounds.getSouth());
            const lngSpan = Math.max(0.01, bounds.getEast() - bounds.getWest());

            const rad = (this._towardDeg * Math.PI) / 180;
            const dNorth = Math.cos(rad);
            const dEast = Math.sin(rad);
            const ux = dEast;
            const uy = -dNorth;
            const pxPerSec = 18 + Math.min(12, this._speedMps) * 9.5;
            const latRate = (pxPerSec / Math.max(1, size.y)) * latSpan;
            const lngRate = (pxPerSec / Math.max(1, size.x)) * lngSpan;
            const trailLen = 22 + Math.min(10, this._speedMps) * 2.4;

            ctx.lineWidth = 1.4;
            ctx.lineCap = 'round';
            for (const p of this._particles) {
                p.age += dt;
                p.lat += dNorth * latRate * dt;
                p.lng += dEast * lngRate * dt;
                if (p.age >= p.maxAge || p.lat < south || p.lat > north || p.lng < west || p.lng > east) {
                    p.lat = south + Math.random() * (north - south);
                    p.lng = west + Math.random() * (east - west);
                    p.age = 0;
                    p.maxAge = 2.8 + Math.random() * 2.5;
                }
                const pt = this._map.latLngToContainerPoint([p.lat, p.lng]);
                if (pt.x < -50 || pt.x > size.x + 50 || pt.y < -50 || pt.y > size.y + 50) continue;
                const lifeFade = Math.sin(Math.min(1, p.age / p.maxAge) * Math.PI);
                const alphaHead = 0.85 * lifeFade;
                const alphaMid = 0.40 * lifeFade;
                const tx = pt.x - ux * trailLen;
                const ty = pt.y - uy * trailLen;
                const grad = ctx.createLinearGradient(tx, ty, pt.x, pt.y);
                grad.addColorStop(0, 'rgba(103, 232, 249, 0)');
                grad.addColorStop(0.6, `rgba(103, 232, 249, ${alphaMid.toFixed(3)})`);
                grad.addColorStop(1, `rgba(207, 250, 254, ${alphaHead.toFixed(3)})`);
                ctx.strokeStyle = grad;
                ctx.beginPath();
                ctx.moveTo(tx, ty);
                ctx.lineTo(pt.x, pt.y);
                ctx.stroke();

                ctx.fillStyle = `rgba(224, 242, 254, ${(alphaHead * 0.95).toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 1.25, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    });

    function renderDailyWindRecord(wind, error = null) {
        layerGroups.dailyWind.clearLayers();
        dailyWindStreamLayer = null;
        const panelArrow = document.getElementById('daily-wind-arrow');
        const legendArrow = document.getElementById('daily-wind-legend-arrow');
        const panelStatus = document.getElementById('daily-wind-status');
        const legendStatus = document.getElementById('daily-wind-legend-status');
        if (!wind) {
            const message = error
                ? `Data angin gagal dimuat; aliran angin dihentikan: ${error.message}`
                : 'Data angin belum tersedia untuk tanggal ini; aliran angin dihentikan.';
            if (panelArrow) panelArrow.classList.add('hidden');
            legendArrow.classList.add('hidden');
            if (panelStatus) panelStatus.textContent = message;
            legendStatus.textContent = message;
            return;
        }

        const toward = ((wind.directionTowardDeg % 360) + 360) % 360;
        const sampleTime = `${wind.timeWit} WIT`;
        const description =
            `${getWindDescription(toward)} · ${wind.speedMps.toFixed(1)} m/s · ${sampleTime} · Angin regional ERA5 (reanalisis)`;
        if (panelArrow) {
            panelArrow.classList.remove('hidden');
            panelArrow.style.transform = `rotate(${toward}deg)`;
            panelArrow.setAttribute('aria-label', `Aliran angin mengarah ke ${getCompassLabel(toward)}`);
        }
        legendArrow.classList.remove('hidden');
        legendArrow.style.transform = `rotate(${toward}deg)`;
        legendArrow.setAttribute('aria-label', `Aliran angin mengarah ke ${getCompassLabel(toward)}`);
        if (panelStatus) panelStatus.textContent = description;
        legendStatus.textContent = description;

        dailyWindStreamLayer = new WindStreamCanvasLayer(
            toward,
            wind.speedMps,
            'Angin regional ERA5',
            { pane: 'dailyWindPane' }
        ).addTo(layerGroups.dailyWind);
    }

    async function loadDailyWindRecord(dateText, requestId) {
        try {
            const manifest = await getDailyWindManifest();
            const wind = manifest.records.find(record => record.date === dateText);
            if (requestId !== dailyModelRequestId || !isDailyMode) return null;
            renderDailyWindRecord(wind || null);
            return wind || null;
        } catch (error) {
            if (requestId !== dailyModelRequestId || !isDailyMode) return null;
            console.error('Gagal memuat data angin harian:', error);
            renderDailyWindRecord(null, error);
            return null;
        }
    }

    function getFeatureRepresentativePoint(feature) {
        if (!feature || !feature.geometry) return null;
        const g = feature.geometry;
        if (g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
        if (g.type === 'Polygon' && g.coordinates[0] && g.coordinates[0][0]) {
            const ring = g.coordinates[0];
            let sumLat = 0, sumLng = 0;
            ring.forEach(c => { sumLng += c[0]; sumLat += c[1]; });
            return [sumLat / ring.length, sumLng / ring.length];
        }
        if (g.type === 'MultiPolygon' && g.coordinates[0] && g.coordinates[0][0] && g.coordinates[0][0][0]) {
            const ring = g.coordinates[0][0];
            let sumLat = 0, sumLng = 0;
            ring.forEach(c => { sumLng += c[0]; sumLat += c[1]; });
            return [sumLat / ring.length, sumLng / ring.length];
        }
        return null;
    }

    let dailyExposureSampler = null;
    let hysplitAnimBounds = null;
    let hysplitAnimWind = null;

    function createRasterExposureSampler(image, bounds) {
        return createMultiFrameMaxSampler(image ? [image] : [], bounds);
    }

    function createMultiFrameMaxSampler(images, bounds) {
        if (!images || !images.length || !bounds || bounds.length < 4) return null;
        const first = images[0];
        const w = first.naturalWidth || first.width;
        const h = first.naturalHeight || first.height;
        if (!w || !h) return null;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        const maxAlphaBuf = new Uint8ClampedArray(w * h);
        let validFrames = 0;
        for (const img of images) {
            if (!img) continue;
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            try {
                const data = ctx.getImageData(0, 0, w, h).data;
                for (let i = 0, p = 3; i < maxAlphaBuf.length; i++, p += 4) {
                    if (data[p] > maxAlphaBuf[i]) maxAlphaBuf[i] = data[p];
                }
                validFrames++;
            } catch (_) {}
        }
        if (!validFrames) return null;
        const [south, west, north, east] = bounds;
        if (north <= south || east <= west) return null;
        return function sampleScore(lat, lng) {
            if (lat < south || lat > north || lng < west || lng > east) return 0;
            const x = Math.min(w - 1, Math.max(0, Math.floor(((lng - west) / (east - west)) * w)));
            const y = Math.min(h - 1, Math.max(0, Math.floor(((north - lat) / (north - south)) * h)));
            let maxAlpha = 0;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= h) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= w) continue;
                    const a = maxAlphaBuf[yy * w + xx];
                    if (a > maxAlpha) maxAlpha = a;
                }
            }
            if (maxAlpha <= 10) return 0;
            return (maxAlpha / 255) * 240;
        };
    }

    let lastExposureMeta = null;

    function updateDailyExposure(sources, windState, rasterSampler, exposureMeta) {
        const popEl = document.getElementById('daily-exposed-pop');
        const facEl = document.getElementById('daily-exposed-fac');
        const listEl = document.getElementById('daily-exposure-list');
        const metaEl = document.getElementById('daily-impact-meta');
        const headlineEl = document.getElementById('daily-impact-headline');
        const tierBodyEl = document.getElementById('daily-exposure-tier-body');
        const facZoneEl = document.getElementById('daily-facility-zone-summary');
        const modelTimeEl = document.getElementById('daily-model-time-info');
        if (!popEl || !facEl || !listEl) return;

        if (rasterSampler !== undefined) {
            dailyExposureSampler = rasterSampler;
        }
        if (exposureMeta !== undefined) {
            lastExposureMeta = exposureMeta;
        }
        const activeSampler = dailyExposureSampler;
        const meta = lastExposureMeta || {
            available: Boolean(activeSampler || (sources && sources.length && windState)),
            timeInfo: 'Harian WIT',
            sourceLabel: activeSampler ? 'Raster HYSPLIT' : 'Ilustrasi hotspot + angin ERA5',
            coverage: 'full'
        };

        const dateLabel = dailyDates[dailyCurrentIndex] ? dailyDateLabel(dailyCurrentIndex) : '-';
        if (metaEl) {
            metaEl.textContent = `${dateLabel} · ${meta.timeInfo || 'Harian WIT'} · ${currentRegionLabel()} · Sumber: ${meta.sourceLabel}`;
        }
        if (modelTimeEl) {
            modelTimeEl.textContent = `Waktu hasil model: ${meta.timeInfo || 'Harian WIT'}.`;
        }

        // Hitung jumlah fasilitas terpetakan pada wilayah aktif
        const mappedCounts = { school: 0, health: 0, airport: 0, port: 0, settlement: 0 };
        let mappedTotal = 0;
        osmFacilityFeatures.forEach(feature => {
            const props = feature.properties || {};
            if (!facilityMatchesCurrentRegion(props)) return;
            mappedTotal++;
            if (Object.prototype.hasOwnProperty.call(mappedCounts, props.category)) {
                mappedCounts[props.category]++;
            }
        });

        const isUnavailable = meta.available === false || (!meta.isZeroValid && !activeSampler && (!sources || !sources.length || !windState));
        if (isUnavailable) {
            popEl.textContent = 'Belum tersedia';
            facEl.textContent = 'Belum tersedia';
            if (headlineEl) {
                headlineEl.textContent = meta.reason || 'Data sebaran belum tersedia untuk menghitung paparan pada tanggal dan wilayah ini.';
            }
            if (tierBodyEl) {
                tierBodyEl.innerHTML = ['Ringan', 'Sedang', 'Tinggi'].map(lbl =>
                    `<tr><td class="py-1.5 pr-2">${lbl}</td><td class="py-1.5 px-2 text-right font-mono text-slate-400">Belum tersedia</td><td class="py-1.5 pl-2 text-right font-mono text-slate-400">-</td></tr>`
                ).join('');
            }
            if (facZoneEl) {
                facZoneEl.innerHTML = `<div><b>Terpetakan di wilayah:</b> ${mappedTotal.toLocaleString('id-ID')} fasilitas</div><div class="text-slate-400"><b>Masuk zona model:</b> Belum tersedia</div>`;
            }
            listEl.innerHTML = '<div class="text-slate-400">Belum ada data sebaran aktif untuk diringkas per distrik.</div>';
            return;
        }

        let exposedPop = 0;
        const tiers = {
            low: { label: 'Ringan', pop: 0, districts: 0 },
            medium: { label: 'Sedang', pop: 0, districts: 0 },
            high: { label: 'Tinggi', pop: 0, districts: 0 }
        };
        const topDistricts = [];
        if (!meta.isZeroValid) {
            districtFeaturesByCode.forEach((feature, code) => {
                if (!districtMatchesCurrentRegion(code, feature)) return;
                const pt = feature.properties.label_point;
                const score = activeSampler ? activeSampler(pt[0], pt[1]) : plumeContributionAtPoint(pt[0], pt[1], sources, windState);
                const pop = popByDistrictCode.get(code) || 0;
                let ratio = 0;
                let tierKey = null;
                if (score > 140) { ratio = 0.65; tierKey = 'high'; }
                else if (score > 45) { ratio = 0.30; tierKey = 'medium'; }
                else if (score > 15) { ratio = 0.10; tierKey = 'low'; }
                if (ratio > 0 && tierKey) {
                    const distExp = Math.round(pop * ratio);
                    exposedPop += distExp;
                    tiers[tierKey].pop += distExp;
                    tiers[tierKey].districts += 1;
                    topDistricts.push({
                        name: feature.properties.WADMKC,
                        parent: feature.properties.KDPKAB === '96.71' ? 'Kota' : 'Kab.',
                        score: Math.round(score),
                        tierLabel: tiers[tierKey].label,
                        pop: distExp
                    });
                }
            });
            topDistricts.sort((a, b) => b.score - a.score);
        }

        let exposedFac = 0;
        const zoneCounts = { school: 0, health: 0, airport: 0, port: 0, settlement: 0 };
        if (!meta.isZeroValid) {
            const facThreshold = activeSampler ? 15 : 45;
            osmFacilityFeatures.forEach(feature => {
                const props = feature.properties || {};
                if (!facilityMatchesCurrentRegion(props)) return;
                const pt = getFeatureRepresentativePoint(feature);
                if (!pt) return;
                const score = activeSampler ? activeSampler(pt[0], pt[1]) : plumeContributionAtPoint(pt[0], pt[1], sources, windState);
                if (score > facThreshold) {
                    exposedFac++;
                    if (Object.prototype.hasOwnProperty.call(zoneCounts, props.category)) {
                        zoneCounts[props.category]++;
                    }
                }
            });
        }

        popEl.textContent = `${exposedPop.toLocaleString('id-ID')} jiwa`;
        facEl.textContent = `${exposedFac.toLocaleString('id-ID')} lokasi`;

        const isPartial = meta.coverage === 'partial' || meta.coverage === 'partial_zero';
        const partialSuffix = isPartial ? ' (cakupan parsial)' : '';
        if (headlineEl) {
            if (exposedPop > 0) {
                const domTier = tiers.high.districts > 0 ? 'hingga tinggi' : (tiers.medium.districts > 0 ? 'ringan–sedang' : 'ringan');
                headlineEl.textContent = `Sekitar ${exposedPop.toLocaleString('id-ID')} jiwa di ${topDistricts.length} distrik diperkirakan berada pada zona paparan relatif ${domTier}${partialSuffix}.`;
            } else {
                headlineEl.textContent = `0 jiwa dan ${exposedFac.toLocaleString('id-ID')} fasilitas terpetakan masuk zona paparan relatif pada tanggal dan wilayah ini${partialSuffix}.`;
            }
        }

        if (tierBodyEl) {
            tierBodyEl.innerHTML = ['low', 'medium', 'high'].map(k => {
                const t = tiers[k];
                const popTxt = t.pop > 0 ? `~${t.pop.toLocaleString('id-ID')} jiwa` : '0 jiwa';
                return `<tr><td class="py-1.5 pr-2 font-medium">${t.label}</td><td class="py-1.5 px-2 text-right font-mono text-amber-200">${popTxt}</td><td class="py-1.5 pl-2 text-right font-mono">${t.districts}</td></tr>`;
            }).join('');
        }

        if (facZoneEl) {
            facZoneEl.innerHTML = `Terpetakan: <b>${mappedTotal.toLocaleString('id-ID')}</b> · Masuk zona: <b>${exposedFac.toLocaleString('id-ID')}</b> <span class="text-slate-400">(${zoneCounts.school} pend · ${zoneCounts.health} kes · ${zoneCounts.airport} bdr · ${zoneCounts.port} pel · ${zoneCounts.settlement} perm)</span>`;
        }

        if (!topDistricts.length) {
            listEl.innerHTML = '<div class="text-slate-400">Tidak ada distrik di atas ambang paparan ringan.</div>';
            return;
        }
        listEl.innerHTML = topDistricts.slice(0, 6).map(d => {
            const badgeCls = d.tierLabel === 'Tinggi'
                ? 'bg-red-500/20 text-red-300 border-red-500/40'
                : d.tierLabel === 'Sedang'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-sky-500/20 text-sky-300 border-sky-500/40';
            return `
                <div class="flex items-center justify-between px-2 py-1 rounded bg-slate-900/70 border border-slate-700/60 gap-2">
                    <span class="text-slate-200 truncate">${d.name} <span class="text-slate-400">(${d.parent})</span></span>
                    <span class="flex items-center gap-1.5 shrink-0">
                        <span class="px-1.5 py-0.5 rounded border text-[9px] font-semibold ${badgeCls}">${d.tierLabel}</span>
                        <span class="font-mono text-amber-300">~${d.pop.toLocaleString('id-ID')}</span>
                    </span>
                </div>
            `;
        }).join('');
    }

    async function loadDailyIllustration(dateText, requestId, sources) {
        const wind = await loadDailyWindRecord(dateText, requestId);
        if (requestId !== dailyModelRequestId || !isDailyMode) return;

        if (!sources.length) {
            document.getElementById('daily-smoke-status').textContent =
                'Data hotspot belum tersedia untuk tanggal ini; sebaran ilustratif tidak ditampilkan.';
            document.getElementById('daily-model-status').textContent =
                'Ilustrasi harian · intensitas relatif tidak ditampilkan karena hotspot tidak tersedia.';
            updateDailyExposure([], null, null, {
                available: false,
                timeInfo: 'Harian WIT',
                sourceLabel: 'Ilustrasi hotspot + angin ERA5',
                reason: 'Data hotspot belum tersedia pada tanggal/wilayah ini untuk menghitung paparan ilustratif.'
            });
            markDailyDateReady(requestId);
            return;
        }
        if (!wind) {
            document.getElementById('daily-smoke-status').textContent =
                'Data angin belum tersedia untuk tanggal ini; hotspot tetap ditampilkan.';
            document.getElementById('daily-model-status').textContent =
                'Ilustrasi harian · intensitas relatif tidak ditampilkan karena data angin belum tersedia.';
            updateDailyExposure([], null, null, {
                available: false,
                timeInfo: 'Harian WIT',
                sourceLabel: 'Ilustrasi hotspot + angin ERA5',
                reason: 'Data angin ERA5 belum tersedia untuk menghitung paparan ilustratif.'
            });
            markDailyDateReady(requestId);
            return;
        }

        dailySmokeSources = sources;
        dailySmokeState = {
            windDir: wind.directionTowardDeg,
            windSpeed: wind.speedMps,
            frpMult: 1,
            plumeOpacity: simState.plumeOpacity
        };
        document.getElementById('daily-smoke-status').textContent = dailySmokeVisible
            ? `Ilustrasi harian aktif · ${sources.length} sumber hotspot; arah dan kecepatan angin mengikuti data tanggal ini.`
            : 'Data hotspot dan angin tersedia; layer gradasi sedang disembunyikan.';
        document.getElementById('daily-model-status').textContent =
            'Ilustrasi harian · intensitas relatif; bukan hasil model HYSPLIT.';
        updateDailyExposure(dailySmokeSources, dailySmokeState, null, {
            available: true,
            timeInfo: `${wind.timeWit} WIT (angin ERA5)`,
            sourceLabel: 'Ilustrasi hotspot + angin ERA5',
            coverage: 'full'
        });
        renderDailySmokeFrame(dailyPlumeProgress);
        markDailyDateReady(requestId);
    }

    function makeDailyPopup(record) {
        const wrapper = document.createElement('div');
        wrapper.className = 'text-xs space-y-1';
        const title = document.createElement('strong');
        title.textContent = 'Titik panas VIIRS/FIRMS';
        wrapper.appendChild(title);
        const fields = [
            `Wilayah: ${parentRegionName(record.parentCode)}`,
            `Tanggal WIT: ${record.witDate}`,
            `Akuisisi UTC: ${record.acqDateUtc} ${record.acqTimeUtc} UTC`,
            `Sensor: ${record.satellite || 'tidak tersedia'} · ${record.instrument || 'instrumen tidak tersedia'} · ${record.version || 'versi tidak tersedia'}`,
            `FRP: ${record.frp == null ? 'tidak tersedia; simulasi memakai bobot relatif 1' : `${record.frp} (satuan belum terverifikasi)`}`,
            `Brightness: ${record.brightness == null ? 'tidak tersedia' : record.brightness} · Brightness T31: ${record.brightT31 == null ? 'tidak tersedia' : record.brightT31}`,
            `Confidence: ${record.confidence || 'tidak tersedia'}`,
            `Sumber: ${record.sourceLabel}`
        ];
        fields.forEach(text => {
            const row = document.createElement('div');
            row.textContent = text;
            wrapper.appendChild(row);
        });
        return wrapper;
    }

    function validateHysplitManifest(manifest) {
        if (!manifest || manifest.version !== 1 || manifest.crs !== 'EPSG:4326' ||
            manifest.palette !== 'sagu-bara-smoke-v1' || !Array.isArray(manifest.rasters)) {
            throw new Error('struktur manifest, CRS, atau palet tidak valid');
        }
        if (!manifest.rasters.length) return manifest;
        if (!manifest.scale || !Number.isFinite(manifest.scale.min) ||
            !Number.isFinite(manifest.scale.max) || manifest.scale.max <= manifest.scale.min ||
            typeof manifest.scale.unit !== 'string' || !manifest.scale.unit.trim()) {
            throw new Error('skala bersama atau satuan raster tidak valid');
        }

        const seenRasterKeys = new Set();
        const rastersPerDate = new Map();
        manifest.rasters.forEach(raster => {
            if (!raster || !dailyDates.includes(raster.date) ||
                typeof raster.file !== 'string' || !/^[a-z0-9._-]+\.png$/i.test(raster.file) ||
                raster.nodataTransparent !== true || !Array.isArray(raster.bounds) ||
                raster.bounds.length !== 4 || !raster.bounds.every(Number.isFinite)) {
                throw new Error('setiap raster harus berupa PNG, NoData transparan, dan memiliki batas WGS 84');
            }
            if (raster.interval != null && (typeof raster.interval !== 'string' || !raster.interval.trim())) {
                throw new Error(`interval raster ${raster.date} harus berupa teks WIT yang tidak kosong`);
            }
            const intervalKey = raster.interval || 'harian';
            const rasterKey = `${raster.date}|${intervalKey}`;
            if (seenRasterKeys.has(rasterKey)) throw new Error(`interval raster ${raster.date} duplikat`);
            const [south, west, north, east] = raster.bounds;
            if (south >= north || west >= east || south < -90 || north > 90 || west < -180 || east > 180) {
                throw new Error(`batas WGS 84 raster ${raster.date} tidak valid`);
            }
            seenRasterKeys.add(rasterKey);
            rastersPerDate.set(raster.date, (rastersPerDate.get(raster.date) || 0) + 1);
        });
        manifest.rasters.forEach(raster => {
            if (rastersPerDate.get(raster.date) > 1 && !raster.interval) {
                throw new Error(`setiap raster pada ${raster.date} memerlukan interval WIT yang berbeda`);
            }
        });
        return manifest;
    }

    function getHysplitManifest() {
        if (!hysplitManifestPromise) {
            hysplitManifestPromise = loadJsonWithFallback('data/harian/hysplit/manifest.json', 'hysplit_manifest')
                .catch(error => {
                    hysplitManifestPromise = null;
                    if (String(error && error.message) === 'HTTP 404') return null;
                    throw error;
                })
                .then(manifest => manifest == null ? null : validateHysplitManifest(manifest));
        }
        return hysplitManifestPromise;
    }

    function preloadHysplitImage(url) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error(`berkas raster tidak dapat dimuat: ${url}`));
            image.src = url;
        });
    }

    const HysplitCanvasLayer = L.Layer.extend({
        initialize: function (image, bounds, wind, opacity, hasPlume, options) {
            L.setOptions(this, options);
            this._image = image;
            this._prevImage = null;
            this._blend = 1;
            this._bounds = L.latLngBounds(bounds);
            this._wind = wind || { directionTowardDeg: 15, speedMps: 2.5 };
            this._opacity = opacity;
            this._reveal = 1;
            this._hasPlume = hasPlume;
            this._rafId = null;
            this._puffs = [];
            this._seeds = this._extractSeeds();
            this._initPuffs();
        },
        setImageData: function (image, bounds, wind, opacity, hasPlume) {
            this._prevImage = this._image;
            this._image = image;
            this._blend = 0;
            this._bounds = L.latLngBounds(bounds);
            this._wind = wind || { directionTowardDeg: 15, speedMps: 2.5 };
            this._opacity = opacity;
            this._reveal = 1;
            this._hasPlume = hasPlume;
            this._seeds = this._extractSeeds();
            this._initPuffs();
        },
        setRevealProgress: function (p) {
            this._reveal = Math.max(0.1, Math.min(1, p));
        },

        _extractSeeds: function () {
            if (!this._hasPlume || !this._image) return [];
            const w = this._image.naturalWidth || this._image.width;
            const h = this._image.naturalHeight || this._image.height;
            if (!w || !h) return [];
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d');
            ctx.drawImage(this._image, 0, 0);
            let data;
            try {
                data = ctx.getImageData(0, 0, w, h).data;
            } catch (_) {
                return [];
            }
            const south = this._bounds.getSouth();
            const north = this._bounds.getNorth();
            const west = this._bounds.getWest();
            const east = this._bounds.getEast();
            const pts = [];
            for (let y = 0; y < h; y += 3) {
                for (let x = 0; x < w; x += 3) {
                    const idx = (y * w + x) * 4;
                    const a = data[idx + 3];
                    if (a > 35) {
                        const lat = north - ((y + 0.5) / h) * (north - south);
                        const lng = west + ((x + 0.5) / w) * (east - west);
                        pts.push({ lat, lng, weight: a / 255 });
                    }
                }
            }
            pts.sort((a, b) => b.weight - a.weight);
            const selected = [];
            const stride = Math.max(1, Math.floor(pts.length / 75));
            for (let i = 0; i < pts.length && selected.length < 75; i += stride) {
                selected.push(pts[i]);
            }
            return selected;
        },

        _initPuffs: function () {
            this._puffs = [];
            if (!this._seeds.length) return;
            this._seeds.forEach((s, idx) => {
                for (let k = 0; k < 3; k++) {
                    this._puffs.push({
                        seedIdx: idx,
                        age: ((idx * 0.17 + k * 0.33) % 1),
                        phase: (idx * 1.9 + k * 2.4) % (Math.PI * 2),
                        jitter: ((idx * 7 + k * 11) % 11) / 11 - 0.5
                    });
                }
            });
        },

        setOpacityValue: function (op) {
            this._opacity = op;
        },

        onAdd: function (map) {
            this._map = map;
            this._canvas = L.DomUtil.create('canvas', 'leaflet-layer smoke-overlay-image hysplit-canvas-layer');
            this._canvas.style.pointerEvents = 'none';
            this._canvas.style.position = 'absolute';
            this._ctx = this._canvas.getContext('2d');
            map.getPane(this.options.pane || 'dailySmokePane').appendChild(this._canvas);
            map.on('move zoom viewreset resize', this._reset, this);
            this._reset();
            this._startLoop();
        },

        onRemove: function (map) {
            if (this._rafId !== null) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
            map.off('move zoom viewreset resize', this._reset, this);
            if (this._canvas && this._canvas.parentNode) this._canvas.parentNode.removeChild(this._canvas);
            this._canvas = null;
            this._map = null;
        },

        _reset: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            if (this._canvas.width !== size.x || this._canvas.height !== size.y) {
                this._canvas.width = size.x;
                this._canvas.height = size.y;
            }
        },

        _startLoop: function () {
            if (this._rafId !== null) return;
            let lastTime = performance.now();
            const step = (now) => {
                if (!this._map || !this._canvas) {
                    this._rafId = null;
                    return;
                }
                const dt = Math.min(0.1, (now - lastTime) / 1000);
                lastTime = now;
                this._draw(now / 1000, dt);
                this._rafId = requestAnimationFrame(step);
            };
            this._rafId = requestAnimationFrame(step);
        },

        _draw: function (tSec, dt) {
            const ctx = this._ctx;
            const canvas = this._canvas;
            if (!ctx || !canvas) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            const nw = this._map.latLngToContainerPoint(this._bounds.getNorthWest());
            const se = this._map.latLngToContainerPoint(this._bounds.getSouthEast());
            const drawW = se.x - nw.x;
            const drawH = se.y - nw.y;
            const windRad = ((this._wind.directionTowardDeg || 0) * Math.PI) / 180;
            const windNorth = Math.cos(windRad);
            const windEast = Math.sin(windRad);

            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.filter = 'blur(2px)';
            if (this._blend < 1) {
                this._blend = Math.min(1, this._blend + dt * 2.8);
            }
            if (this._prevImage && this._blend < 1) {
                ctx.globalAlpha = this._opacity * (1 - this._blend);
                ctx.drawImage(this._prevImage, nw.x, nw.y, drawW, drawH);
            }
            ctx.globalAlpha = this._opacity * (this._prevImage && this._blend < 1 ? this._blend : 1);
            if (this._reveal >= 0.99 || drawW <= 2 || drawH <= 2) {
                ctx.drawImage(this._image, nw.x, nw.y, drawW, drawH);
            } else {
                // Sapuan maju searah angin (menyamai gerak plume simulasi ilustratif)
                if (!this._workCanvas) this._workCanvas = document.createElement('canvas');
                const wc = this._workCanvas;
                const iw = Math.max(1, this._image.naturalWidth || this._image.width);
                const ih = Math.max(1, this._image.naturalHeight || this._image.height);
                if (wc.width !== iw || wc.height !== ih) {
                    wc.width = iw;
                    wc.height = ih;
                }
                const wctx = wc.getContext('2d');
                wctx.globalCompositeOperation = 'source-over';
                wctx.clearRect(0, 0, iw, ih);
                wctx.drawImage(this._image, 0, 0, iw, ih);

                const cx = iw * 0.5;
                const cy = ih * 0.5;
                const dx = windEast * iw * 0.55;
                const dy = -windNorth * ih * 0.55;
                const x0 = cx - dx;
                const y0 = cy - dy;
                const x1 = cx + dx;
                const y1 = cy + dy;
                const front = Math.max(0.02, Math.min(1, this._reveal));
                const soft = 0.22;
                const grad = wctx.createLinearGradient(x0, y0, x1, y1);
                grad.addColorStop(0, 'rgba(255,255,255,1)');
                grad.addColorStop(Math.max(0, front - soft), 'rgba(255,255,255,1)');
                grad.addColorStop(Math.min(1, front + 0.02), 'rgba(255,255,255,0)');
                grad.addColorStop(1, 'rgba(255,255,255,0)');
                wctx.globalCompositeOperation = 'destination-in';
                wctx.fillStyle = grad;
                wctx.fillRect(0, 0, iw, ih);

                ctx.drawImage(wc, nw.x, nw.y, drawW, drawH);
            }
            ctx.restore();

            if (!this._puffs.length) return;
            const speed = Math.max(0.8, this._wind.speedMps || 2.5);
            const driftKm = (7 + speed * 2.4) * Math.max(0.2, this._reveal);
            const rate = 0.08 + speed * 0.015;
            const zoomScale = Math.pow(2, this._map.getZoom() - 10);

            ctx.save();
            for (let i = 0; i < this._puffs.length; i++) {
                const puff = this._puffs[i];
                const seed = this._seeds[puff.seedIdx];
                if (!seed) continue;
                puff.age = (puff.age + dt * rate) % 1;
                const dKm = puff.age * driftKm;
                const curl = Math.sin(tSec * 1.1 + puff.phase + puff.age * 3.5) * (0.45 + puff.age * 1.0) + puff.jitter * 1.0;
                const dNorth = dKm * windNorth - curl * windEast;
                const dEast = dKm * windEast + curl * windNorth;
                const pLat = seed.lat + dNorth / 110.574;
                const pLng = seed.lng + dEast / (111.32 * Math.cos((seed.lat * Math.PI) / 180));
                const pt = this._map.latLngToContainerPoint([pLat, pLng]);
                if (pt.x < -70 || pt.y < -70 || pt.x > canvas.width + 70 || pt.y > canvas.height + 70) continue;

                const radiusPx = Math.max(11, (14 + puff.age * 32) * Math.min(2.2, Math.max(0.6, zoomScale)));
                const alpha = this._opacity * 0.38 * Math.sin(puff.age * Math.PI) * seed.weight;
                if (alpha <= 0.01) continue;
                const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radiusPx);
                grad.addColorStop(0, `rgba(247, 151, 66, ${alpha.toFixed(3)})`);
                grad.addColorStop(0.50, `rgba(225, 69, 45, ${(alpha * 0.52).toFixed(3)})`);
                grad.addColorStop(1, 'rgba(127, 29, 29, 0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radiusPx, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
    });

    const HysplitAnimCanvasLayer = L.Layer.extend({
        initialize: function (frames, bounds, wind, opacity, options) {
            L.setOptions(this, options);
            this._frames = frames; // [{ timeWit, img }]
            this._bounds = L.latLngBounds(bounds);
            this._wind = wind || { directionTowardDeg: 15, speedMps: 2.5 };
            this._opacity = opacity;
            this._pos = 0;
            this._rafId = null;
            this._puffs = [];
            this._seeds = this._extractSeeds(0);
            this._initPuffs();
        },
        _extractSeeds: function (frameIdx) {
            const f = this._frames[frameIdx];
            if (!f || !f.img) return [];
            const w = f.img.naturalWidth || f.img.width;
            const h = f.img.naturalHeight || f.img.height;
            if (!w || !h) return [];
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d');
            ctx.drawImage(f.img, 0, 0);
            let data;
            try {
                data = ctx.getImageData(0, 0, w, h).data;
            } catch (_) {
                return [];
            }
            const south = this._bounds.getSouth();
            const north = this._bounds.getNorth();
            const west = this._bounds.getWest();
            const east = this._bounds.getEast();
            const pts = [];
            for (let y = 0; y < h; y += 3) {
                for (let x = 0; x < w; x += 3) {
                    const a = data[(y * w + x) * 4 + 3];
                    if (a > 35) {
                        pts.push({
                            lat: north - ((y + 0.5) / h) * (north - south),
                            lng: west + ((x + 0.5) / w) * (east - west),
                            weight: a / 255
                        });
                    }
                }
            }
            pts.sort((a, b) => b.weight - a.weight);
            // Ambil sampel merata di seluruh area asap (bukan hanya 1 klaster terpadat)
            const selected = [];
            const stride = Math.max(1, Math.floor(pts.length / 75));
            for (let i = 0; i < pts.length && selected.length < 75; i += stride) {
                selected.push(pts[i]);
            }
            return selected;
        },
        _initPuffs: function () {
            this._puffs = [];
            if (!this._seeds.length) return;
            this._seeds.forEach((s, idx) => {
                for (let k = 0; k < 3; k++) {
                    this._puffs.push({
                        seedIdx: idx,
                        age: ((idx * 0.17 + k * 0.33) % 1),
                        phase: (idx * 1.9 + k * 2.4) % (Math.PI * 2),
                        jitter: ((idx * 7 + k * 11) % 11) / 11 - 0.5
                    });
                }
            });
        },
        setPosition: function (pos) {
            const prevIdx = Math.round(this._pos);
            this._pos = Math.max(0, Math.min(this._frames.length - 1, pos));
            const nextIdx = Math.round(this._pos);
            if (nextIdx !== prevIdx) {
                this._seeds = this._extractSeeds(nextIdx);
                if (this._puffs.length !== this._seeds.length * 3) this._initPuffs();
            }
        },
        onAdd: function (map) {
            this._map = map;
            this._canvas = L.DomUtil.create('canvas', 'leaflet-layer smoke-overlay-image hysplit-anim-canvas-layer');
            this._canvas.style.pointerEvents = 'none';
            this._canvas.style.position = 'absolute';
            this._ctx = this._canvas.getContext('2d');
            map.getPane(this.options.pane || 'dailySmokePane').appendChild(this._canvas);
            map.on('move zoom viewreset resize', this._reset, this);
            this._reset();
            this._startLoop();
        },
        onRemove: function (map) {
            if (this._rafId !== null) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
            map.off('move zoom viewreset resize', this._reset, this);
            if (this._canvas && this._canvas.parentNode) this._canvas.parentNode.removeChild(this._canvas);
            this._canvas = null;
            this._map = null;
        },
        _reset: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            if (this._canvas.width !== size.x || this._canvas.height !== size.y) {
                this._canvas.width = size.x;
                this._canvas.height = size.y;
            }
        },
        _startLoop: function () {
            if (this._rafId !== null) return;
            let lastTime = performance.now();
            const step = (now) => {
                if (!this._map || !this._canvas) {
                    this._rafId = null;
                    return;
                }
                const dt = Math.min(0.1, (now - lastTime) / 1000);
                lastTime = now;
                this._redraw(now / 1000, dt);
                this._rafId = requestAnimationFrame(step);
            };
            this._rafId = requestAnimationFrame(step);
        },
        _redraw: function (tSec, dt) {
            const ctx = this._ctx;
            const canvas = this._canvas;
            if (!ctx || !canvas || !this._frames.length) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const nw = this._map.latLngToContainerPoint(this._bounds.getNorthWest());
            const se = this._map.latLngToContainerPoint(this._bounds.getSouthEast());
            const w = se.x - nw.x;
            const h = se.y - nw.y;

            const idxA = Math.floor(this._pos);
            const idxB = Math.min(this._frames.length - 1, idxA + 1);
            const frac = this._pos - idxA;

            const speed = Math.max(0.8, this._wind.speedMps || 2.5);
            const windRad = ((this._wind.directionTowardDeg || 0) * Math.PI) / 180;
            const windNorth = Math.cos(windRad);
            const windEast = Math.sin(windRad);
            const advectPx = 6 + speed * 2.5;
            const advX = windEast * advectPx;
            const advY = -windNorth * advectPx;

            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.filter = 'blur(2.5px)';
            if (idxA === idxB || frac <= 0.001) {
                ctx.globalAlpha = this._opacity * 0.85;
                ctx.drawImage(this._frames[idxA].img, nw.x, nw.y, w, h);
            } else {
                ctx.globalAlpha = this._opacity * 0.85 * (1 - frac);
                ctx.drawImage(this._frames[idxA].img, nw.x + advX * frac, nw.y + advY * frac, w, h);
                ctx.globalAlpha = this._opacity * 0.85 * frac;
                ctx.drawImage(this._frames[idxB].img, nw.x + advX * (frac - 1), nw.y + advY * (frac - 1), w, h);
            }
            ctx.restore();

            if (!this._puffs.length) return;
            const driftKm = 7 + speed * 2.6;
            const rate = 0.22 + speed * 0.035;
            const zoomScale = Math.pow(2, this._map.getZoom() - 10);

            ctx.save();
            for (let i = 0; i < this._puffs.length; i++) {
                const puff = this._puffs[i];
                const seed = this._seeds[puff.seedIdx];
                if (!seed) continue;
                puff.age = (puff.age + dt * rate) % 1;
                const dKm = puff.age * driftKm;
                const curl = Math.sin(tSec * 2.1 + puff.phase + puff.age * 4.5) * (0.45 + puff.age * 1.1) + puff.jitter * 1.1;
                const pLat = seed.lat + (dKm * windNorth - curl * windEast) / 110.574;
                const pLng = seed.lng + (dKm * windEast + curl * windNorth) / (111.32 * Math.cos((seed.lat * Math.PI) / 180));
                const pt = this._map.latLngToContainerPoint([pLat, pLng]);
                if (pt.x < -70 || pt.y < -70 || pt.x > canvas.width + 70 || pt.y > canvas.height + 70) continue;
                const radiusPx = Math.max(11, (14 + puff.age * 34) * Math.min(2.2, Math.max(0.6, zoomScale)));
                const alpha = this._opacity * 0.38 * Math.sin(puff.age * Math.PI) * seed.weight;
                if (alpha <= 0.01) continue;
                const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radiusPx);
                grad.addColorStop(0, `rgba(247, 151, 66, ${alpha.toFixed(3)})`);
                grad.addColorStop(0.50, `rgba(225, 69, 45, ${(alpha * 0.52).toFixed(3)})`);
                grad.addColorStop(1, 'rgba(127, 29, 29, 0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radiusPx, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
    });

    function getHysplitAnimManifest() {
        if (!hysplitAnimManifestPromise) {
            hysplitAnimManifestPromise = loadJsonWithFallback('data/harian/hysplit_anim/manifest.json', 'hysplit_anim_manifest')
                .catch(error => {
                    hysplitAnimManifestPromise = null;
                    if (String(error && error.message) === 'HTTP 404') return null;
                    throw error;
                });
        }
        return hysplitAnimManifestPromise;
    }

    function stopHysplitAnimPlayback() {
        if (hysplitAnimTimer !== null) {
            cancelAnimationFrame(hysplitAnimTimer);
            hysplitAnimTimer = null;
        }
        const btn = document.getElementById('hysplit-anim-play-btn');
        if (btn) btn.textContent = 'Putar animasi asap';
    }

    const hysplitAnimToggle = document.getElementById('hysplit-anim-toggle');
    const STANDARD_HYSPLIT_TIMES = ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'];
    let hysplitAnimMissingTimes = [];

    function isHysplitAnimActive() {
        return dailySmokeMethod.value === 'hysplit' && Boolean(hysplitAnimToggle && hysplitAnimToggle.checked);
    }

    function updateExposurePeriodNote() {
        const noteEl = document.getElementById('daily-exposure-period-note');
        if (noteEl) noteEl.classList.toggle('hidden', !isHysplitAnimActive());
    }

    async function syncHysplitAnimAvailability(dateText) {
        const noteEl = document.getElementById('hysplit-anim-availability-note');
        if (!hysplitAnimToggle || !noteEl) return null;
        if (dailySmokeMethod.value !== 'hysplit') {
            noteEl.classList.add('hidden');
            updateExposurePeriodNote();
            return null;
        }
        try {
            const animManifest = await getHysplitAnimManifest();
            const dateFrames = animManifest && animManifest.dates ? animManifest.dates[dateText] : null;
            if (!dateFrames || dateFrames.length < 2) {
                hysplitAnimToggle.disabled = true;
                hysplitAnimToggle.checked = false;
                hysplitAnimMissingTimes = [];
                noteEl.textContent = 'Animasi belum tersedia untuk tanggal ini';
                noteEl.classList.remove('hidden');
                updateExposurePeriodNote();
                return null;
            }
            hysplitAnimToggle.disabled = false;
            const present = new Set(dateFrames.map(f => f.timeWit));
            hysplitAnimMissingTimes = STANDARD_HYSPLIT_TIMES.filter(t => !present.has(t));
            if (hysplitAnimMissingTimes.length) {
                noteEl.textContent = `Sebagian frame tersedia (${dateFrames.length}/8 interval · celah waktu: ${hysplitAnimMissingTimes.join(', ')} WIT)`;
                noteEl.classList.remove('hidden');
            } else {
                noteEl.classList.add('hidden');
            }
            updateExposurePeriodNote();
            return animManifest;
        } catch (_) {
            hysplitAnimToggle.disabled = true;
            hysplitAnimToggle.checked = false;
            hysplitAnimMissingTimes = [];
            noteEl.textContent = 'Animasi belum tersedia untuk tanggal ini';
            noteEl.classList.remove('hidden');
            updateExposurePeriodNote();
            return null;
        }
    }

    function updateHysplitAnimLabel(dateText, pos) {
        if (!hysplitAnimFrames.length) return;
        const idx = Math.min(hysplitAnimFrames.length - 1, Math.round(pos));
        const frame = hysplitAnimFrames[idx];
        const gapSuffix = hysplitAnimMissingTimes.length
            ? ` · celah: ${hysplitAnimMissingTimes.join(', ')} WIT`
            : '';
        document.getElementById('hysplit-anim-time-label').textContent =
            `${dateText} · ${frame.timeWit} WIT (Frame ${idx + 1}/${hysplitAnimFrames.length}${gapSuffix})`;
        document.getElementById('hysplit-anim-slider').value = idx;
        const periodEl = document.getElementById('hysplit-legend-period');
        if (periodEl) {
            periodEl.textContent = `Periode: Interval 3-jam WIT (${dateText} · ${frame.timeWit} WIT)`;
        }
    }

    async function loadDailyHysplitAnim(date, requestId, displayLayer) {
        stopHysplitAnimPlayback();
        hysplitAnimFrames = [];
        hysplitAnimLayer = null;
        const controls = document.getElementById('hysplit-anim-controls');
        try {
            const [animManifest, hManifest] = await Promise.all([
                getHysplitAnimManifest(),
                getHysplitManifest().catch(() => null)
            ]);
            if (requestId !== dailyModelRequestId || !isDailyMode) return;
            // Hormati pilihan interval HYSPLIT (mis. uji satu titik vs semua titik) bila tersedia
            const dayRasters = hManifest && hManifest.rasters ? hManifest.rasters.filter(item => item.date === date) : [];
            const intervalSelect = document.getElementById('daily-hysplit-time');
            const intervalContainer = document.getElementById('daily-hysplit-time-container');
            if (dayRasters.length) {
                const previousInterval = intervalSelect.value;
                intervalSelect.innerHTML = '';
                dayRasters.forEach(item => {
                    const option = document.createElement('option');
                    option.value = item.interval || 'harian';
                    option.textContent = item.interval || 'Harian';
                    intervalSelect.appendChild(option);
                });
                const chosen = dayRasters.find(item => (item.interval || 'harian') === previousInterval) || dayRasters[0];
                intervalSelect.value = chosen.interval || 'harian';
                intervalContainer.classList.toggle('hidden', dayRasters.length < 2);
            } else {
                intervalContainer.classList.add('hidden');
            }

            const dateFrames = animManifest && animManifest.dates ? animManifest.dates[date] : null;
            if (!dateFrames || dateFrames.length < 2) {
                if (hysplitAnimToggle) {
                    hysplitAnimToggle.disabled = true;
                    hysplitAnimToggle.checked = false;
                }
                const noteEl = document.getElementById('hysplit-anim-availability-note');
                if (noteEl) {
                    noteEl.textContent = 'Animasi belum tersedia untuk tanggal ini';
                    noteEl.classList.remove('hidden');
                }
                updateExposurePeriodNote();
                controls.classList.add('hidden');
                await loadDailyHysplitRaster(date, requestId, displayLayer);
                return;
            }

            const present = new Set(dateFrames.map(f => f.timeWit));
            hysplitAnimMissingTimes = STANDARD_HYSPLIT_TIMES.filter(t => !present.has(t));

            document.getElementById('daily-smoke-status').textContent = 'Memuat frame animasi HYSPLIT per 3 jam WIT…';
            const loaded = await Promise.all(dateFrames.map(async item => {
                const img = await preloadHysplitImage(`data/harian/hysplit_anim/${item.file}`);
                return { timeWit: item.timeWit, img };
            }));
            if (requestId !== dailyModelRequestId || !isDailyMode) return;

            hysplitAnimFrames = loaded;
            hysplitAnimPos = 0;
            const slider = document.getElementById('hysplit-anim-slider');
            slider.min = 0;
            slider.max = loaded.length - 1;
            slider.value = 0;
            controls.classList.remove('hidden');
            updateHysplitAnimLabel(date, 0);

            document.getElementById('hysplit-scale-min').textContent = animManifest.scale.min;
            document.getElementById('hysplit-scale-max').textContent = animManifest.scale.max;
            document.getElementById('hysplit-scale-unit').textContent = animManifest.scale.unit;
            document.getElementById('hysplit-scale-unit-end').textContent = animManifest.scale.unit;
            document.getElementById('hysplit-legend-note').textContent =
                'Gerakan di antara dua waktu keluaran (per 3 jam WIT) adalah transisi visual; nilai dan bentuk tetap mengikuti grid HYSPLIT.';
            document.getElementById('daily-plume-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-empty-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-legend').classList.remove('hidden');
            document.getElementById('daily-model-status').textContent =
                `Animasi sebaran HYSPLIT · ${loaded.length} frame per 3 jam WIT (tekan Putar animasi asap).`;
            document.getElementById('daily-smoke-status').textContent = displayLayer
                ? `Animasi HYSPLIT aktif (${loaded.length} interval 3-jam WIT). Tekan "Putar animasi asap" untuk memutar dalam tanggal ${date}.`
                : 'Frame animasi HYSPLIT tersedia; layer gradasi sedang disembunyikan.';

            let windForDay = null;
            try {
                const wManifest = await getDailyWindManifest();
                windForDay = wManifest.records.find(r => r.date === date) || null;
            } catch (_) {}
            hysplitAnimBounds = animManifest.bounds;
            hysplitAnimWind = windForDay;
            if (displayLayer) {
                hysplitAnimLayer = new HysplitAnimCanvasLayer(
                    loaded,
                    [[animManifest.bounds[0], animManifest.bounds[1]], [animManifest.bounds[2], animManifest.bounds[3]]],
                    windForDay,
                    simState.plumeOpacity,
                    { pane: 'dailySmokePane' }
                ).addTo(layerGroups.dailySmoke);
            }
            const allDaySampler = createMultiFrameMaxSampler(loaded.map(f => f.img), animManifest.bounds);
            updateDailyExposure(
                [],
                windForDay ? { windDir: windForDay.directionTowardDeg, windSpeed: windForDay.speedMps, frpMult: 1, plumeOpacity: simState.plumeOpacity } : null,
                allDaySampler,
                {
                    available: true,
                    timeInfo: loaded.length < 8 ? `${loaded.length}/8 interval 3-jam WIT (parsial)` : 'Akumulasi 8 interval 3-jam WIT',
                    sourceLabel: 'Raster Animasi HYSPLIT',
                    coverage: loaded.length < 8 ? 'partial' : 'full'
                }
            );
            markDailyDateReady(requestId);
        } catch (error) {
            if (requestId !== dailyModelRequestId || !isDailyMode) return;
            controls.classList.add('hidden');
            document.getElementById('daily-smoke-status').textContent = `Animasi HYSPLIT gagal dimuat: ${error.message}`;
            markDailyDateReady(requestId);
        }
    }

    async function loadDailyHysplitRaster(date, requestId, displayLayer) {
        try {
            const manifest = await getHysplitManifest();
            if (requestId !== dailyModelRequestId || !isDailyMode) return;
            const dayRasters = manifest ? manifest.rasters.filter(item => item.date === date) : [];
            const intervalSelect = document.getElementById('daily-hysplit-time');
            const intervalContainer = document.getElementById('daily-hysplit-time-container');
            const previousInterval = intervalSelect.value;
            intervalSelect.innerHTML = '';
            if (!dayRasters.length) {
                const unavailable = 'Hasil model belum tersedia untuk tanggal ini.';
                document.getElementById('daily-model-status').textContent = unavailable;
                document.getElementById('daily-smoke-status').textContent = unavailable;
                document.getElementById('daily-hysplit-legend').classList.add('hidden');
                document.getElementById('daily-hysplit-empty-legend').classList.remove('hidden');
                intervalContainer.classList.add('hidden');
                updateDailyExposure([], null, null, {
                    available: false,
                    timeInfo: 'Harian WIT',
                    sourceLabel: 'Raster HYSPLIT',
                    reason: 'Hasil model HYSPLIT belum tersedia untuk tanggal ini.'
                });
                markDailyDateReady(requestId);
                return;
            }
            dayRasters.forEach(item => {
                const option = document.createElement('option');
                option.value = item.interval || 'harian';
                option.textContent = item.interval || 'Harian';
                intervalSelect.appendChild(option);
            });
            const raster = dayRasters.find(item => (item.interval || 'harian') === previousInterval) || dayRasters[0];
            intervalSelect.value = raster.interval || 'harian';
            intervalContainer.classList.toggle('hidden', dayRasters.length < 2);

            const imageUrl = `data/harian/hysplit/${raster.file}`;
            document.getElementById('daily-model-status').textContent = 'Memuat raster HYSPLIT…';
            document.getElementById('daily-smoke-status').textContent = 'Memuat raster HYSPLIT untuk tanggal WIT terpilih…';
            const hysplitImg = await preloadHysplitImage(imageUrl);
            let windForDay = null;
            try {
                const wManifest = await getDailyWindManifest();
                windForDay = wManifest.records.find(r => r.date === date) || null;
            } catch (_) {}
            if (requestId !== dailyModelRequestId || !isDailyMode) return;

            const [south, west, north, east] = raster.bounds;
            document.getElementById('hysplit-scale-min').textContent = manifest.scale.min;
            document.getElementById('hysplit-scale-max').textContent = manifest.scale.max;
            document.getElementById('hysplit-scale-unit').textContent = manifest.scale.unit;
            document.getElementById('hysplit-scale-unit-end').textContent = manifest.scale.unit;
            document.getElementById('hysplit-legend-note').textContent =
                'Skala bersama periode; NoData transparan. Batas dan orientasi mengikuti raster.';
            document.getElementById('daily-plume-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-empty-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-legend').classList.remove('hidden');
            const covNote = raster.coverage === 'full_zero'
                ? ' · cakupan harian penuh (24 jam WIT), hasil valid bernilai nol'
                : raster.coverage === 'partial_zero'
                    ? ' · hasil valid bernilai nol (cakupan parsial, 0 titik AOI)'
                    : raster.coverage === 'partial'
                        ? ` · cakupan parsial (${raster.steps || '?'}/8 interval WIT)`
                        : ' · cakupan harian penuh (24 jam WIT)';
            const periodEl = document.getElementById('hysplit-legend-period');
            if (periodEl) {
                periodEl.textContent = (raster.coverage === 'partial' || raster.coverage === 'partial_zero')
                    ? `Periode: Parsial (${raster.steps || '?'}/8 interval WIT · ${date})`
                    : `Periode: Rata-rata 24 jam WIT (${date})`;
            }
            document.getElementById('daily-model-status').textContent =
                `Raster HYSPLIT tersedia${raster.interval ? ` · ${raster.interval}` : ''}${covNote} · skala ${manifest.scale.min}–${manifest.scale.max} ${manifest.scale.unit}.`;
            document.getElementById('daily-smoke-status').textContent = displayLayer
                ? (raster.coverage === 'full_zero'
                    ? 'Hasil HYSPLIT valid bernilai nol (24 jam WIT).'
                    : raster.coverage === 'partial_zero'
                        ? 'Hasil HYSPLIT valid bernilai nol (parsial, 0 titik AOI).'
                        : 'Raster HYSPLIT aktif (sebaran asap relatif · WGS 84).')
                : 'Raster tersedia; gradasi asap sedang disembunyikan.';
            if (displayLayer) {
                const hasPlume = raster.coverage !== 'full_zero' && raster.coverage !== 'partial_zero';
                if (dailySmokeOverlay && typeof dailySmokeOverlay.setImageData === 'function' && layerGroups.dailySmoke.hasLayer(dailySmokeOverlay)) {
                    dailySmokeOverlay.setImageData(hysplitImg, [[south, west], [north, east]], windForDay, simState.plumeOpacity, hasPlume);
                } else {
                    layerGroups.dailySmoke.clearLayers();
                    dailySmokeOverlay = new HysplitCanvasLayer(
                        hysplitImg,
                        [[south, west], [north, east]],
                        windForDay,
                        simState.plumeOpacity,
                        hasPlume,
                        { pane: 'dailySmokePane' }
                    ).addTo(layerGroups.dailySmoke);
                }
                // Preload gambar hari berikutnya agar transisi Play tanpa jeda
                const nextIdx = dailyDates.indexOf(date) + 1;
                if (nextIdx > 0 && nextIdx < dailyDates.length && manifest && manifest.rasters) {
                    const nextRaster = manifest.rasters.find(item => item.date === dailyDates[nextIdx]);
                    if (nextRaster) preloadHysplitImage(`data/harian/hysplit/${nextRaster.file}`).catch(() => {});
                }
            } else {
                layerGroups.dailySmoke.clearLayers();
                dailySmokeOverlay = null;
            }
            const hasPlumeRaster = raster.coverage !== 'full_zero' && raster.coverage !== 'partial_zero';
            const rasterSampler = hasPlumeRaster ? createRasterExposureSampler(hysplitImg, [south, west, north, east]) : null;
            const rasterTimeInfo = raster.interval
                ? raster.interval
                : (raster.coverage === 'partial' || raster.coverage === 'partial_zero')
                    ? `Parsial (${raster.steps || '?'}/8 interval WIT)`
                    : '24 jam penuh WIT';
            updateDailyExposure(
                hasPlumeRaster ? recordsForDate(date) : [],
                windForDay ? { windDir: windForDay.directionTowardDeg, windSpeed: windForDay.speedMps, frpMult: 1, plumeOpacity: simState.plumeOpacity } : null,
                rasterSampler,
                {
                    available: true,
                    isZeroValid: !hasPlumeRaster,
                    timeInfo: rasterTimeInfo,
                    sourceLabel: 'Raster HYSPLIT',
                    coverage: raster.coverage || 'full'
                }
            );
            markDailyDateReady(requestId);
        } catch (error) {
            if (requestId !== dailyModelRequestId || !isDailyMode) return;
            console.error('Gagal memuat raster HYSPLIT harian:', error);
            const message = `Raster HYSPLIT gagal dimuat: ${error.message}`;
            document.getElementById('daily-model-status').textContent = message;
            document.getElementById('daily-smoke-status').textContent = message;
            document.getElementById('daily-hysplit-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-empty-legend').classList.remove('hidden');
            markDailyDateReady(requestId);
        }
    }

    function updateDailyChart() {
        if (!dailyChart) {
            dailyChart = new Chart(document.getElementById('dailyChart').getContext('2d'), {
                type: 'bar',
                data: {
                    labels: dailyDates.map(date => {
                        const parsed = new Date(`${date}T00:00:00Z`);
                        return `${parsed.getUTCDate()} ${monthNamesShortId[parsed.getUTCMonth()]}`;
                    }),
                    datasets: [
                        { label: 'Kota Sorong', data: [], backgroundColor: '#a78bfa', borderRadius: 3 },
                        { label: 'Kabupaten Sorong', data: [], backgroundColor: '#a3b18a', borderRadius: 3 }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: true, labels: { color: '#cbd5e1', boxWidth: 10, font: { size: 9 } } },
                        tooltip: {
                            callbacks: {
                                label: context => `${context.dataset.label}: ${context.parsed.y} rekaman sumber`
                            }
                        }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            ticks: { precision: 0, color: '#94a3b8', font: { size: 9 } },
                            grid: { color: '#1e293b' }
                        },
                        x: { ticks: { color: '#94a3b8', font: { size: 8 }, maxRotation: 0 }, grid: { display: false } }
                    }
                }
            });
        }
        const city = dailyDates.map(date => {
            const count = dailyRecords.filter(record => record.witDate === date && record.parentCode === '96.71').length;
            return count ? count : null;
        });
        const county = dailyDates.map(date => {
            const count = dailyRecords.filter(record => record.witDate === date && record.parentCode === '96.01').length;
            return count ? count : null;
        });
        dailyChart.data.datasets[0].data = city;
        dailyChart.data.datasets[1].data = county;
        dailyChart.update();
    }

    function updateDailyDay(resetSmokeProgress = false) {
        const modelRequestId = ++dailyModelRequestId;
        if (isDailyMode) dailyDateReady = false;
        layerGroups.dailyWind.clearLayers();
        const pArrow = document.getElementById('daily-wind-arrow');
        if (pArrow) pArrow.classList.add('hidden');
        document.getElementById('daily-wind-legend-arrow').classList.add('hidden');
        const dateText = dailyDates[dailyCurrentIndex];
        const dayLabel = dailyDateLabel(dailyCurrentIndex);
        const dayRecords = recordsForDate(dateText);
        const visibleRecords = dayRecords.filter(recordMatchesCurrentRegion);
        let smokeRecords = visibleRecords;
        if (regionFilter.value === 'all_download') {
            const aoiOnly = visibleRecords.filter(record => record.parentCode);
            smokeRecords = aoiOnly.length ? aoiOnly : visibleRecords.slice(0, 60);
        } else if (smokeRecords.length > 60) {
            smokeRecords = smokeRecords.slice().sort((a, b) => (b.frp || 0) - (a.frp || 0)).slice(0, 60);
        }
        const cityCount = dayRecords.filter(record => record.parentCode === '96.71').length;
        const countyCount = dayRecords.filter(record => record.parentCode === '96.01').length;
        if (resetSmokeProgress) dailyPlaybackElapsed = 0;
        dailyPlumeProgress = dailyTimer === null
            ? 1
            : dailyDateReady
                ? Math.min(1, (dailyPlaybackElapsed + performance.now() - dailyPlaybackStartedAt) / (manualScenarioDuration / dailyPlaybackSpeed))
                : 0;

        document.getElementById('daily-date-label').textContent = dayLabel;
        document.getElementById('daily-date-picker').value = dateText;
        document.getElementById('daily-date-slider').value = dailyCurrentIndex;
        document.getElementById('daily-prev-btn').disabled = dailyCurrentIndex === 0;
        document.getElementById('daily-next-btn').disabled = dailyCurrentIndex === dailyDates.length - 1;
        document.getElementById('daily-prev-btn').classList.toggle('opacity-50', dailyCurrentIndex === 0);
        document.getElementById('daily-next-btn').classList.toggle('opacity-50', dailyCurrentIndex === dailyDates.length - 1);
        document.getElementById('daily-summary-date').textContent = dayLabel;
        document.getElementById('daily-summary-region').textContent = `Wilayah: ${currentRegionLabel()}`;
        document.getElementById('daily-summary-source').textContent = `${dailySourceLabel}. ` + (visibleRecords.length
            ? `${visibleRecords.length.toLocaleString('id-ID')} deteksi pada tanggal WIT ini. ${regionFilter.value === 'all_download' ? `${smokeRecords.length.toLocaleString('id-ID')} deteksi di AOI dipakai untuk ilustrasi; deteksi luar AOI tetap ditampilkan sebagai hotspot.` : ''} Cakupan pengamatan tidak tercantum, jadi data kosong bukan bukti nihil hotspot.`
            : 'Data hotspot belum tersedia untuk tanggal/wilayah ini; cakupan pengamatan harian tidak terkonfirmasi.');
        document.getElementById('daily-city-count').textContent = cityCount ? `${cityCount} rekaman` : 'Data hotspot belum tersedia';
        document.getElementById('daily-county-count').textContent = countyCount ? `${countyCount} rekaman` : 'Data hotspot belum tersedia';
        stopHysplitAnimPlayback();
        hysplitAnimFrames = [];
        hysplitAnimLayer = null;
        hysplitAnimPos = 0;
        const modelMessage = 'Hasil model belum tersedia untuk tanggal ini.';
        const isHysplitFamily = dailySmokeMethod.value === 'hysplit';
        const toggleWrap = document.getElementById('hysplit-anim-toggle-wrap');
        if (toggleWrap) toggleWrap.classList.toggle('hidden', !isDailyMode || !isHysplitFamily);
        updateExposurePeriodNote();
        const animCtrlEl = document.getElementById('hysplit-anim-controls');
        if (animCtrlEl) animCtrlEl.classList.add('hidden');
        document.getElementById('daily-model-status').textContent = isHysplitFamily
            ? 'Hasil model HYSPLIT · memeriksa data tanggal ini…'
            : 'Ilustrasi harian · intensitas relatif.';
        document.getElementById('daily-smoke-status').textContent = isHysplitFamily
            ? modelMessage
            : !dailySmokeToggle.checked
                ? 'Gradasi asap disembunyikan; simbol hotspot tetap dapat ditampilkan.'
                : visibleRecords.length
                    ? 'Memeriksa ketersediaan angin untuk tanggal ini…'
                    : 'Data hotspot belum tersedia untuk tanggal/wilayah ini; gradasi hari sebelumnya telah dibersihkan.';
        const pStatus = document.getElementById('daily-wind-status');
        if (pStatus) {
            pStatus.textContent = isHysplitFamily
                ? 'Memeriksa data angin untuk tanggal ini…'
                : 'Memeriksa ketersediaan angin untuk tanggal ini…';
        }
        document.getElementById('daily-wind-legend-status').textContent =
            'Memeriksa ketersediaan angin untuk tanggal ini…';
        document.getElementById('daily-plume-legend').classList.toggle(
            'hidden', !isDailyMode || isHysplitFamily
        );
        if (isDailyMode && isHysplitFamily) {
            document.getElementById('daily-hysplit-empty-legend').classList.add('hidden');
        } else {
            document.getElementById('daily-hysplit-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-empty-legend').classList.add('hidden');
        }
        document.getElementById('daily-hysplit-time-container').classList.add('hidden');
        document.getElementById('daily-facility-status').textContent =
            'Daftar fasilitas yang tersedia berasal dari skenario manual; sumber dan validasi lokasinya tidak tercatat. Nilai paparan harian tidak dihitung.';

        layerGroups.dailyHotspots.clearLayers();
        visibleRecords.forEach(record => {
            const marker = L.circleMarker([record.lat, record.lng], {
                renderer: firmsCanvasRenderer,
                pane: 'dailyHotspotPane',
                radius: 2.8,
                color: record.parentCode === '96.71' ? '#6d4b8a' : record.parentCode === '96.01' ? '#526c3c' : '#7b3b20',
                weight: 0.65,
                fillColor: record.parentCode === '96.71' ? '#c8a9e4' : record.parentCode === '96.01' ? '#b7cc91' : '#f5a45f',
                fillOpacity: 0.9
            });
            marker.bindPopup(makeDailyPopup(record), { maxWidth: 280 });
            layerGroups.dailyHotspots.addLayer(marker);
        });

        layerGroups.dailyFacilities.clearLayers();
        layerGroups.dailyOsmFacilities.clearLayers();
        const selectedFacilities = vitalFacilities.filter(facility => {
            const classification = classifyCoordinates(facility.lat, facility.lng);
            return classification && (regionFilter.value === 'all_download' || regionFilter.value === 'all' ||
                (regionFilter.value === 'kota_sorong' && classification.parentCode === '96.71') ||
                (regionFilter.value === 'kabupaten_sorong' && classification.parentCode === '96.01') ||
                (regionFilter.value.indexOf('district:') === 0 && classification.districtCode === regionFilter.value.slice('district:'.length)));
        });
        selectedFacilities.forEach(facility => {
            const marker = L.circleMarker([facility.lat, facility.lng], {
                pane: 'dailyFacilityPane',
                radius: 5,
                color: '#99f6e4',
                weight: 1.5,
                fillColor: '#0f766e',
                fillOpacity: 0.9
            });
            const popup = document.createElement('div');
            popup.className = 'text-xs';
            const facilityTitle = document.createElement('strong');
            facilityTitle.textContent = facility.name;
            popup.appendChild(facilityTitle);
            const facilityInfo = document.createElement('div');
            facilityInfo.textContent = `${facility.district} · lokasi skenario manual; tidak ada nilai paparan harian terverifikasi.`;
            popup.appendChild(facilityInfo);
            marker.bindPopup(popup);
            layerGroups.dailyFacilities.addLayer(marker);
        });
        updateOsmFacilityLayers();

        const keepSmokeForTransition = isDailyMode && dailySmokeMethod.value === 'hysplit' &&
            dailySmokeOverlay && typeof dailySmokeOverlay.setImageData === 'function';
        if (!keepSmokeForTransition) {
            dailySmokeOverlay = null;
        }
        dailySmokeSources = [];
        dailySmokeState = null;
        dailySmokeVisible = false;
        if (isDailyMode) {
            const layerPreferences = {
                'layer-hotspots': dailyHotspotsToggle.checked && firmsHotspotsToggle.checked,
                'layer-facilities': document.getElementById('layer-facilities').checked,
                'layer-wind': document.getElementById('layer-wind').checked,
                'layer-plume': dailySmokeToggle.checked && document.getElementById('layer-plume').checked
            };
            Object.keys(layerPreferences).forEach(id => {
                const group = id === 'layer-hotspots' ? layerGroups.dailyHotspots :
                    id === 'layer-facilities' ? layerGroups.dailyFacilities :
                        id === 'layer-wind' ? layerGroups.dailyWind : layerGroups.dailySmoke;
                if (id === 'layer-plume') {
                    if (!keepSmokeForTransition || !layerPreferences[id]) {
                        layerGroups.dailySmoke.clearLayers();
                        dailySmokeOverlay = null;
                    }
                    dailySmokeVisible = layerPreferences[id];
                    if (dailySmokeMethod.value === 'hysplit') {
                        loadDailyWindRecord(dateText, modelRequestId);
                        syncHysplitAnimAvailability(dateText).then(() => {
                            if (modelRequestId !== dailyModelRequestId || !isDailyMode) return;
                            if (isHysplitAnimActive()) {
                                loadDailyHysplitAnim(dateText, modelRequestId, layerPreferences[id]);
                            } else {
                                loadDailyHysplitRaster(dateText, modelRequestId, layerPreferences[id]);
                            }
                        });
                    } else {
                        stopHysplitAnimPlayback();
                        loadDailyIllustration(dateText, modelRequestId, smokeRecords);
                    }
                }
                if (layerPreferences[id]) map.addLayer(group);
                else map.removeLayer(group);
            });
        }
        document.getElementById('daily-export-btn').disabled = visibleRecords.length === 0;
        document.getElementById('daily-export-btn').classList.toggle('opacity-50', visibleRecords.length === 0);
        if (isDailyMode) {
            document.getElementById('firms-summary-status').textContent =
                `${visibleRecords.length.toLocaleString('id-ID')} deteksi · ${dateText} WIT · ${currentRegionLabel()}`;
        }
        updateDailyChart();
    }

    function stopDailyPlayback() {
        if (dailyTimer !== null) {
            if (dailyDateReady) dailyPlaybackElapsed += performance.now() - dailyPlaybackStartedAt;
            clearInterval(dailyTimer);
            dailyTimer = null;
        }
        dailyPlayButton.textContent = dailyCurrentIndex === dailyDates.length - 1 ? 'Putar ulang' : 'Play';
        dailyPlayButton.setAttribute('aria-label', dailyCurrentIndex === dailyDates.length - 1 ? 'Putar ulang perkembangan harian' : 'Putar perkembangan harian');
    }

    function setDailyIndex(index) {
        dailyCurrentIndex = Math.max(0, Math.min(dailyDates.length - 1, Number(index)));
        dailyPlaybackElapsed = 0;
        dailyPlaybackStartedAt = performance.now();
        updateDailyDay(true);
        if (dailyTimer === null) stopDailyPlayback();
    }

    function startDailyPlayback() {
        if (dailyTimer !== null) {
            stopDailyPlayback();
            return;
        }
        if (dailyCurrentIndex === dailyDates.length - 1) setDailyIndex(0);
        stopHysplitAnimPlayback();
        dailyPlayButton.textContent = 'Jeda';
        dailyPlayButton.setAttribute('aria-label', 'Jeda perkembangan harian');
        dailyPlaybackStartedAt = performance.now();
        dailyTimer = setInterval(() => {
            if (!dailyDateReady) return;
            const duration = manualScenarioDuration / dailyPlaybackSpeed;
            const hold = dailyFrameHoldDuration / dailyPlaybackSpeed;
            const elapsed = dailyPlaybackElapsed + performance.now() - dailyPlaybackStartedAt;
            const progress = Math.min(1, elapsed / duration);
            if (isHysplitAnimActive() && hysplitAnimFrames.length >= 2) {
                hysplitAnimPos = progress * (hysplitAnimFrames.length - 1);
                if (hysplitAnimLayer) hysplitAnimLayer.setPosition(hysplitAnimPos);
                updateHysplitAnimLabel(dailyDates[dailyCurrentIndex], hysplitAnimPos);
            } else if (dailySmokeMethod.value === 'hysplit') {
                if (dailySmokeOverlay && typeof dailySmokeOverlay.setRevealProgress === 'function') {
                    dailySmokeOverlay.setRevealProgress(progress);
                }
            } else if (elapsed < duration) {
                renderDailySmokeFrame(progress);
            } else if (dailyPlumeProgress < 1) {
                renderDailySmokeFrame(1);
            }
            if (elapsed < duration + hold) return;
            if (dailyCurrentIndex >= dailyDates.length - 1) {
                stopDailyPlayback();
                return;
            }
            dailyCurrentIndex++;
            dailyPlaybackElapsed = 0;
            dailyPlaybackStartedAt = performance.now();
            updateDailyDay(true);
        }, 40);
    }

    function setDailyMode(enabled) {
        if (isDailyMode === enabled) {
            return;
        }
        isDailyMode = enabled;
        if (enabled) {
            stopManualPlayback();
            dailyPlaybackElapsed = 0;
            dailyPlumeProgress = 1;
            manualSettingsSnapshot = {
                windDir: simState.windDir,
                windSpeed: simState.windSpeed,
                frpMult: simState.frpMult,
                plumeOpacity: simState.plumeOpacity,
                timeValue: document.getElementById('time-slider').value
            };
        } else {
            stopDailyPlayback();
            stopHysplitAnimPlayback();
            if (manualSettingsSnapshot) {
                simState.windDir = manualSettingsSnapshot.windDir;
                simState.windSpeed = manualSettingsSnapshot.windSpeed;
                simState.frpMult = manualSettingsSnapshot.frpMult;
                simState.plumeOpacity = manualSettingsSnapshot.plumeOpacity;
                document.getElementById('sim-wind-dir').value = simState.windDir;
                document.getElementById('wind-dir-display').textContent = `${simState.windDir}° · ${getWindDescription(simState.windDir)}`;
                document.getElementById('wind-direction-description').textContent =
                    `${getWindDescription(simState.windDir)}. Panah menunjukkan arah gerak asap.`;
                document.getElementById('sim-wind-speed').value = simState.windSpeed;
                document.getElementById('wind-speed-display').textContent = `${simState.windSpeed.toFixed(1)} m/s`;
                document.getElementById('sim-frp-mult').value = simState.frpMult;
                document.getElementById('frp-mult-display').textContent = simState.frpMult === 1 ? '1.0x (Normal)' : `${simState.frpMult.toFixed(1)}x`;
                document.getElementById('plume-opacity-slider').value = Math.round(simState.plumeOpacity * 100);
                document.getElementById('plume-opacity-val').textContent = `${Math.round(simState.plumeOpacity * 100)}%`;
                document.getElementById('time-slider').value = manualSettingsSnapshot.timeValue;
            }
        }
        document.getElementById('daily-source-panel').classList.toggle('hidden', !enabled);
        const leftTabsHeader = document.getElementById('left-tabs-header');
        if (leftTabsHeader) {
            leftTabsHeader.classList.toggle('grid-cols-1', enabled);
            leftTabsHeader.classList.toggle('grid-cols-2', !enabled);
        }
        if (enabled) {
            const layersTabBtn = document.getElementById('tab-btn-layers');
            if (layersTabBtn) layersTabBtn.click();
        }
        const simTabBtn = document.getElementById('tab-btn-sim');
        if (simTabBtn) simTabBtn.classList.toggle('hidden', enabled);
        document.querySelectorAll('.manual-only-layer').forEach(element => element.classList.toggle('hidden', enabled));
        document.getElementById('manual-timebar').classList.toggle('hidden', enabled);
        document.getElementById('daily-timebar').classList.toggle('hidden', !enabled);
        document.getElementById('manual-plume-legend').classList.toggle('hidden', enabled);
        document.getElementById('daily-plume-legend').classList.toggle('hidden', !enabled);
        document.getElementById('daily-wind-legend').classList.toggle('hidden', !enabled);
        if (!enabled) {
            document.getElementById('daily-hysplit-legend').classList.add('hidden');
            document.getElementById('daily-hysplit-empty-legend').classList.add('hidden');
        }
        document.getElementById('wind-layer-label').textContent =
            enabled ? 'Aliran angin · ERA5' : 'Angin skenario';
        const plumeLbl = document.getElementById('plume-layer-label');
        if (plumeLbl) plumeLbl.textContent = enabled ? 'Sebaran asap (HYSPLIT / Harian)' : 'Sebaran asap ilustratif';
        document.getElementById('manual-analysis-content').classList.toggle('hidden', enabled);
        document.getElementById('daily-analysis-content').classList.toggle('hidden', !enabled);
        document.getElementById('right-sidebar-title').innerHTML = enabled
            ? '<i class="fas fa-calendar-day text-amber-400"></i> Perkembangan Harian'
            : '<i class="fas fa-chart-pie text-teal-400"></i> Ringkasan Analisis Dampak';

        [layerGroups.burned, layerGroups.aod, layerGroups.plume, layerGroups.wind, layerGroups.dailyWind,
            layerGroups.hotspots, layerGroups.firmsHotspots, layerGroups.facilities,
            layerGroups.osmFacilities, layerGroups.dailyOsmFacilities].forEach(group => map.removeLayer(group));
        if (!enabled) {
            map.removeLayer(layerGroups.dailySmoke);
            map.removeLayer(layerGroups.dailyHotspots);
            map.removeLayer(layerGroups.dailyFacilities);
            Object.entries({
                'layer-burned': layerGroups.burned,
                'layer-wind': layerGroups.wind,
                'layer-plume': layerGroups.plume,
                'layer-aod': layerGroups.aod,
                'layer-hotspots': layerGroups.hotspots,
                'layer-facilities': layerGroups.facilities
            }).forEach(([id, group]) => {
                if (document.getElementById(id).checked) map.addLayer(group);
            });
            if (firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
            renderAllLayers();
            updateOsmFacilityLayers();
        } else {
            document.getElementById('daily-opacity-slider').value = Math.round(simState.plumeOpacity * 100);
            document.getElementById('daily-opacity-value').textContent = `${Math.round(simState.plumeOpacity * 100)}%`;
            updateDailyDay();
        }
        setTimeout(() => map.invalidateSize(), 50);
    }

    function parseCsv(text) {
        const rows = [];
        let row = [];
        let field = '';
        let quoted = false;
        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            if (quoted) {
                if (char === '"' && text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else if (char === '"') {
                    quoted = false;
                } else {
                    field += char;
                }
            } else if (char === '"' && field.length === 0) {
                quoted = true;
            } else if (char === ',') {
                row.push(field);
                field = '';
            } else if (char === '\n' || char === '\r') {
                if (char === '\r' && text[i + 1] === '\n') i++;
                row.push(field);
                if (row.some(value => value.trim() !== '')) rows.push(row);
                row = [];
                field = '';
            } else {
                field += char;
            }
        }
        row.push(field);
        if (row.some(value => value.trim() !== '')) rows.push(row);
        return rows;
    }

    function csvHeaderIndex(headers, candidates) {
        return headers.findIndex(header => candidates.includes(header.trim().toLowerCase()));
    }

    function importFirmsCsv(text, fileName, onlyAoi = false) {
        if (!parentFeaturesByCode.size) throw new Error('Batas BIG belum selesai dimuat; coba impor kembali sebentar lagi.');
        const rows = parseCsv(text);
        if (rows.length < 2) throw new Error('CSV tidak memiliki baris data.');
        const headers = rows[0].map((header, index) => (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim().toLowerCase());
        const columns = {
            lat: csvHeaderIndex(headers, ['latitude', 'lat']),
            lng: csvHeaderIndex(headers, ['longitude', 'lon', 'long']),
            date: csvHeaderIndex(headers, ['acq_date', 'acquisition_date', 'date']),
            time: csvHeaderIndex(headers, ['acq_time', 'acquisition_time', 'time']),
            frp: csvHeaderIndex(headers, ['frp']),
            confidence: csvHeaderIndex(headers, ['confidence']),
            satellite: csvHeaderIndex(headers, ['satellite']),
            instrument: csvHeaderIndex(headers, ['instrument']),
            version: csvHeaderIndex(headers, ['version']),
            brightness: csvHeaderIndex(headers, ['brightness']),
            brightT31: csvHeaderIndex(headers, ['bright_t31']),
            scan: csvHeaderIndex(headers, ['scan']),
            track: csvHeaderIndex(headers, ['track']),
            daynight: csvHeaderIndex(headers, ['daynight'])
        };
        if (columns.lat < 0 || columns.lng < 0 || columns.date < 0 || columns.time < 0) {
            throw new Error('Kolom wajib tidak lengkap. Diperlukan latitude, longitude, acq_date, dan acq_time.');
        }
        let accepted = 0;
        let outsideAoi = 0;
        let invalid = 0;
        let outOfPeriod = 0;
        let duplicates = 0;
        rows.slice(1).forEach(values => {
            const lat = Number(values[columns.lat]);
            const lng = Number(values[columns.lng]);
            const dateUtc = String(values[columns.date] || '').trim();
            const time = acquisitionDateWit(dateUtc, values[columns.time]);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || !time) {
                invalid++;
                return;
            }
            if (dailyDateIndex(time.date) < 0) {
                outOfPeriod++;
                return;
            }
            const classification = classifyCoordinates(lat, lng);
            if (!classification) {
                outsideAoi++;
                if (onlyAoi) return;
            }
            const frpValue = columns.frp >= 0 ? optionalNumber(values[columns.frp]) : null;
            const record = {
                lat,
                lng,
                frp: frpValue,
                confidence: columns.confidence >= 0 ? String(values[columns.confidence] || '').trim() : '',
                satellite: columns.satellite >= 0 ? String(values[columns.satellite] || '').trim() : '',
                instrument: columns.instrument >= 0 ? String(values[columns.instrument] || '').trim() : '',
                version: columns.version >= 0 ? String(values[columns.version] || '').trim() : '',
                brightness: columns.brightness >= 0 ? optionalNumber(values[columns.brightness]) : null,
                brightT31: columns.brightT31 >= 0 ? optionalNumber(values[columns.brightT31]) : null,
                scan: columns.scan >= 0 ? optionalNumber(values[columns.scan]) : null,
                track: columns.track >= 0 ? optionalNumber(values[columns.track]) : null,
                daynight: columns.daynight >= 0 ? String(values[columns.daynight] || '').trim() : '',
                acqDateUtc: dateUtc,
                acqTimeUtc: normalizeAcquisitionTime(values[columns.time]).hhmm,
                witDate: time.date,
                parentCode: classification ? classification.parentCode : null,
                districtCode: classification ? classification.districtCode : null,
                sourceLabel: fileName
            };
            if (addDailyRecord(record)) accepted++;
            else duplicates++;
        });
        return { accepted, outsideAoi, invalid, outOfPeriod, duplicates };
    }

    async function loadDailyHotspots() {
        const status = document.getElementById('daily-auto-source-status');
        try {
            let csvText = null;
            try {
                const response = await fetch('data/harian/hotspots-firms.csv');
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                csvText = await response.text();
            } catch (fetchErr) {
                if (window.dataBatas && window.dataBatas.firms_csv) {
                    csvText = window.dataBatas.firms_csv;
                } else {
                    throw fetchErr;
                }
            }
            const result = importFirmsCsv(csvText, 'hotspots-firms.csv');
            dailySourceLabel = 'NASA FIRMS VIIRS 375 m · CSV lokal';
            const datesWithData = new Set(dailyRecords.map(record => record.witDate));
            const outsideAoi = dailyRecords.filter(record => !record.parentCode).length;
            status.textContent = `${dailyRecords.length.toLocaleString('id-ID')} deteksi valid dalam periode (${outsideAoi.toLocaleString('id-ID')} di luar AOI Sorong); ${datesWithData.size}/25 hari memiliki rekaman.`;
            document.getElementById('daily-import-status').textContent =
                `CSV lokal dimuat otomatis; ${result.outOfPeriod} rekaman di luar periode WIT diabaikan. Impor ulang tidak menggandakan deteksi.`;
            document.getElementById('daily-summary-source').textContent = dailySourceLabel;
            const visibleRecords = renderAllPeriodHotspots();
            if (firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
            updateDailyDay();
        } catch (error) {
            status.textContent = `Data hotspot otomatis belum tersedia (${error.message}); gunakan impor CSV FIRMS.`;
            dailySourceLabel = 'Data hotspot belum tersedia';
        }
    }

    // 7. EVENT LISTENERS UI & INTERAKSI
    // Helper Toast
    let toastTimeout;
    function showToast(msg) {
        const el = document.getElementById('toast-msg');
        document.getElementById('toast-text').textContent = msg;
        el.classList.remove('hidden');
        clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => el.classList.add('hidden'), 2600);
    }

    // Toggle Sidebars
    document.getElementById('toggle-left-sidebar').addEventListener('click', () => {
        document.getElementById('left-sidebar').classList.toggle('hidden');
        setTimeout(() => map.invalidateSize(), 310);
    });

    document.getElementById('toggle-right-sidebar').addEventListener('click', () => {
        const rs = document.getElementById('right-sidebar');
        rs.classList.toggle('hidden');
        rs.classList.toggle('flex');
        setTimeout(() => map.invalidateSize(), 310);
    });
    document.getElementById('close-right-sidebar').addEventListener('click', () => {
        const rs = document.getElementById('right-sidebar');
        rs.classList.add('hidden');
        rs.classList.remove('flex');
    });

    // Tabs Switcher (Left Sidebar)
    const tabBtnLayers = document.getElementById('tab-btn-layers');
    const tabBtnSim = document.getElementById('tab-btn-sim');
    const tabContentLayers = document.getElementById('tab-content-layers');
    const tabContentSim = document.getElementById('tab-content-sim');

    tabBtnLayers.addEventListener('click', () => {
        tabBtnLayers.className = 'tab-btn active py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-teal-600 text-white shadow';
        tabBtnSim.className = 'tab-btn py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-400 hover:text-white hover:bg-slate-800 transition' + (isDailyMode ? ' hidden' : '');
        tabContentLayers.classList.remove('hidden');
        tabContentSim.classList.add('hidden');
        document.getElementById('daily-source-panel').classList.toggle('hidden', !isDailyMode);
    });

    tabBtnSim.addEventListener('click', () => {
        tabBtnSim.className = 'tab-btn active py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-teal-600 text-white shadow';
        tabBtnLayers.className = 'tab-btn py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-400 hover:text-white hover:bg-slate-800 transition';
        tabContentSim.classList.remove('hidden');
        tabContentLayers.classList.add('hidden');
        document.getElementById('daily-source-panel').classList.add('hidden');
    });

    // Layer Visibility Checkboxes
    const layerCheckboxes = {
        'layer-hotspots': layerGroups.hotspots,
        'layer-burned': layerGroups.burned,
        'layer-wind': layerGroups.wind,
        'layer-plume': layerGroups.plume,
        'layer-aod': layerGroups.aod,
        'layer-firms-hotspots': layerGroups.firmsHotspots,
        'layer-admin-parents': layerGroups.adminParents,
        'layer-facilities': layerGroups.facilities,
        'layer-osm-facilities': layerGroups.osmFacilities
    };

    Object.entries(layerCheckboxes).forEach(([id, group]) => {
        document.getElementById(id).addEventListener('change', (e) => {
            if (isDailyMode) {
                if (id === 'layer-wind') {
                    if (e.target.checked) map.addLayer(layerGroups.dailyWind);
                    else map.removeLayer(layerGroups.dailyWind);
                    return;
                }
                if (id === 'layer-hotspots') {
                    return;
                }
                if (id === 'layer-firms-hotspots') {
                    dailyHotspotsToggle.checked = e.target.checked;
                    if (e.target.checked) map.addLayer(layerGroups.dailyHotspots);
                    else map.removeLayer(layerGroups.dailyHotspots);
                    return;
                }
                if (id === 'layer-plume') {
                    dailySmokeToggle.checked = e.target.checked;
                    if (e.target.checked && dailySmokeMethod.value === 'simulation') map.addLayer(layerGroups.dailySmoke);
                    else map.removeLayer(layerGroups.dailySmoke);
                    updateDailyDay();
                    return;
                }
                if (id === 'layer-facilities') {
                    if (e.target.checked) map.addLayer(layerGroups.dailyFacilities);
                    else map.removeLayer(layerGroups.dailyFacilities);
                    return;
                }
                if (id === 'layer-osm-facilities') {
                    updateOsmFacilityLayers();
                    return;
                }
                if (id === 'layer-aod') {
                    if (e.target.checked) map.addLayer(layerGroups.aod);
                    else map.removeLayer(layerGroups.aod);
                    return;
                }
                if (id !== 'layer-admin-parents') return;
            }
            if (e.target.checked) map.addLayer(group);
            else map.removeLayer(group);
        });
    });

    districtLayerCheckbox.addEventListener('change', updateDistrictLayerVisibility);

    document.querySelectorAll('.osm-cat-toggle').forEach(cb => {
        cb.addEventListener('change', () => {
            if (!osmFacilitiesToggle.checked && cb.checked) {
                osmFacilitiesToggle.checked = true;
            }
            updateOsmFacilityLayers();
        });
    });

    // Opacity Slider
    document.getElementById('plume-opacity-slider').addEventListener('input', (e) => {
        const val = parseInt(e.target.value);
        simState.plumeOpacity = val / 100;
        document.getElementById('plume-opacity-val').textContent = `${val}%`;
        renderAllLayers();
        if (isDailyMode) updateDailyDay();
    });

    dailyOpacitySlider.addEventListener('input', e => {
        const val = parseInt(e.target.value);
        simState.plumeOpacity = val / 100;
        document.getElementById('daily-opacity-value').textContent = `${val}%`;
        document.getElementById('plume-opacity-slider').value = val;
        document.getElementById('plume-opacity-val').textContent = `${val}%`;
        if (isHysplitAnimActive() && hysplitAnimLayer) {
            hysplitAnimLayer._opacity = simState.plumeOpacity;
        } else if (dailySmokeMethod.value === 'hysplit' && dailySmokeOverlay && typeof dailySmokeOverlay.setOpacityValue === 'function') {
            dailySmokeOverlay.setOpacityValue(simState.plumeOpacity);
        } else if (dailySmokeState) {
            dailySmokeState.plumeOpacity = simState.plumeOpacity;
            renderDailySmokeFrame(dailyPlumeProgress);
        }
    });

    dailySmokeMethod.addEventListener('change', () => {
        stopHysplitAnimPlayback();
        updateDailyDay();
    });
    if (hysplitAnimToggle) {
        hysplitAnimToggle.addEventListener('change', () => {
            if (!isDailyMode || dailySmokeMethod.value !== 'hysplit') return;
            const dateText = dailyDates[dailyCurrentIndex];
            const requestId = ++dailyModelRequestId;
            dailyDateReady = false;
            updateExposurePeriodNote();
            layerGroups.dailySmoke.clearLayers();
            dailySmokeOverlay = null;
            if (hysplitAnimToggle.checked) {
                loadDailyHysplitAnim(dateText, requestId, dailySmokeToggle.checked);
            } else {
                stopHysplitAnimPlayback();
                const animCtrlEl = document.getElementById('hysplit-anim-controls');
        if (animCtrlEl) animCtrlEl.classList.add('hidden');
                loadDailyHysplitRaster(dateText, requestId, dailySmokeToggle.checked);
            }
        });
    }
    const hysplitSpeedEl = document.getElementById('hysplit-anim-speed');
    if (hysplitSpeedEl) {
        hysplitSpeedEl.addEventListener('change', e => {
            hysplitAnimSpeed = parseFloat(e.target.value) || 1;
        });
    }
    let lastAnimExposureIdx = -1;
    function syncHysplitAnimExposure(pos, force = false) {
        if (!hysplitAnimFrames.length || !hysplitAnimBounds) return;
        const idx = Math.min(hysplitAnimFrames.length - 1, Math.round(pos));
        if (!force && idx === lastAnimExposureIdx) return;
        lastAnimExposureIdx = idx;
        const cumSampler = createMultiFrameMaxSampler(hysplitAnimFrames.slice(0, idx + 1).map(f => f.img), hysplitAnimBounds);
        updateDailyExposure(
            [],
            hysplitAnimWind ? { windDir: hysplitAnimWind.directionTowardDeg, windSpeed: hysplitAnimWind.speedMps, frpMult: 1, plumeOpacity: simState.plumeOpacity } : null,
            cumSampler,
            {
                available: true,
                timeInfo: `Akumulasi s.d. ${hysplitAnimFrames[idx].timeWit} WIT`,
                sourceLabel: 'Raster Animasi HYSPLIT',
                coverage: hysplitAnimFrames.length < 8 ? 'partial' : 'full'
            }
        );
    }

    const hysplitSliderEl = document.getElementById('hysplit-anim-slider');
    if (hysplitSliderEl) {
        hysplitSliderEl.addEventListener('input', e => {
            stopHysplitAnimPlayback();
            hysplitAnimPos = Number(e.target.value) || 0;
            if (hysplitAnimLayer) hysplitAnimLayer.setPosition(hysplitAnimPos);
            updateHysplitAnimLabel(dailyDates[dailyCurrentIndex], hysplitAnimPos);
            syncHysplitAnimExposure(hysplitAnimPos, true);
        });
    }
    const hysplitPlayBtnEl = document.getElementById('hysplit-anim-play-btn');
    if (hysplitPlayBtnEl) {
        hysplitPlayBtnEl.addEventListener('click', () => {
        if (!hysplitAnimFrames.length) return;
        const btn = document.getElementById('hysplit-anim-play-btn');
        if (hysplitAnimTimer !== null) {
            stopHysplitAnimPlayback();
            return;
        }
        if (hysplitAnimPos >= hysplitAnimFrames.length - 1) hysplitAnimPos = 0;
        lastAnimExposureIdx = -1;
        syncHysplitAnimExposure(hysplitAnimPos, true);
        btn.textContent = 'Jeda';
        let lastTs = performance.now();
        const step = (now) => {
            if (!isDailyMode || !isHysplitAnimActive() || !hysplitAnimFrames.length) {
                stopHysplitAnimPlayback();
                return;
            }
            const dt = Math.min(0.1, (now - lastTs) / 1000);
            lastTs = now;
            hysplitAnimPos += dt * 0.9 * hysplitAnimSpeed;
            if (hysplitAnimPos >= hysplitAnimFrames.length - 1) {
                hysplitAnimPos = hysplitAnimFrames.length - 1;
                if (hysplitAnimLayer) hysplitAnimLayer.setPosition(hysplitAnimPos);
                updateHysplitAnimLabel(dailyDates[dailyCurrentIndex], hysplitAnimPos);
                syncHysplitAnimExposure(hysplitAnimPos);
                stopHysplitAnimPlayback();
                return;
            }
            if (hysplitAnimLayer) hysplitAnimLayer.setPosition(hysplitAnimPos);
            updateHysplitAnimLabel(dailyDates[dailyCurrentIndex], hysplitAnimPos);
            syncHysplitAnimExposure(hysplitAnimPos);
            hysplitAnimTimer = requestAnimationFrame(step);
        };
        hysplitAnimTimer = requestAnimationFrame(step);
        });
    }
    document.getElementById('daily-hysplit-time').addEventListener('change', updateDailyDay);
    dailySmokeToggle.addEventListener('change', () => {
        document.getElementById('layer-plume').checked = dailySmokeToggle.checked;
        updateDailyDay();
    });
    dailyHotspotsToggle.addEventListener('change', () => {
        firmsHotspotsToggle.checked = dailyHotspotsToggle.checked;
        if (dailyHotspotsToggle.checked) map.addLayer(layerGroups.dailyHotspots);
        else map.removeLayer(layerGroups.dailyHotspots);
    });
    firmsHotspotsToggle.addEventListener('change', e => {
        dailyHotspotsToggle.checked = e.target.checked;
    });
    document.getElementById('layer-plume').addEventListener('change', e => {
        dailySmokeToggle.checked = e.target.checked;
    });

    // Simulasi On-the-Fly Sliders
    function getCompassLabel(deg) {
        const dirs = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
        return dirs[Math.round(deg / 45) % 8];
    }

    function getWindDescription(directionDeg) {
        const toward = ((directionDeg % 360) + 360) % 360;
        const from = (toward + 180) % 360;
        return `Angin dari ${getCompassLabel(from)} · asap menuju ${getCompassLabel(toward)}`;
    }

    function formatSavedSummary(sc) {
        const dirWord = getCompassLabel(sc.windDir).toLowerCase();
        const spd = sc.windSpeed.toFixed(1).replace('.', ',');
        const frp = sc.frpMult.toFixed(1).replace('.', ',');
        return `Tersimpan · ${sc.hotspots.length} titik · menuju ${dirWord} (${sc.windDir}°) · ${spd} m/s · FRP ${frp}×`;
    }

    function markScenarioDirty() {
        if (!savedScenario) return;
        scenarioHasUnsavedChanges = true;
        const st = document.getElementById('scenario-save-status');
        if (st) {
            st.textContent = 'Perubahan belum disimpan';
            st.className = 'text-[11px] text-orange-300 font-semibold leading-snug';
        }
    }

    function renderSimHotspotList() {
        const listEl = document.getElementById('sim-hotspot-list');
        if (!listEl) return;
        listEl.innerHTML = '';
        hotspots.forEach((hs, idx) => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-slate-900/40 border border-slate-700/50';
            const label = document.createElement('label');
            label.className = 'flex items-center gap-1.5 cursor-pointer truncate';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = hs.active !== false;
            cb.className = 'rounded border-slate-600 accent-orange-500';
            cb.addEventListener('change', () => {
                hs.active = cb.checked;
                markScenarioDirty();
                renderAllLayers(false);
            });
            const txt = document.createElement('span');
            txt.className = 'truncate text-slate-300';
            txt.textContent = `${hs.id} (${hs.lat.toFixed(2)}, ${hs.lng.toFixed(2)})`;
            label.append(cb, txt);
            row.appendChild(label);
            if (!hs.isDefault) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'text-[10px] text-red-400 hover:text-red-300 px-1';
                del.title = 'Hapus titik';
                del.textContent = '×';
                del.addEventListener('click', () => {
                    hotspots.splice(idx, 1);
                    renderSimHotspotList();
                    markScenarioDirty();
                    renderAllLayers(false);
                });
                row.appendChild(del);
            }
            listEl.appendChild(row);
        });
    }

    const clearDefaultBtn = document.getElementById('clear-default-fires-btn');
    if (clearDefaultBtn) clearDefaultBtn.addEventListener('click', () => {
        hotspots.forEach(hs => {
            if (hs.isDefault) hs.active = false;
        });
        renderSimHotspotList();
        markScenarioDirty();
        renderAllLayers(false);
    });

    document.getElementById('sim-wind-dir').addEventListener('input', (e) => {
        simState.windDir = parseInt(e.target.value);
        document.getElementById('wind-dir-display').textContent = `${simState.windDir}° · ${getWindDescription(simState.windDir)}`;
        document.getElementById('wind-direction-description').textContent =
            `${getWindDescription(simState.windDir)}. Panah menunjukkan arah gerak asap.`;
        markScenarioDirty();
        if (isDailyMode) updateDailyDay();
        else renderAllLayers(false);
    });

    document.getElementById('sim-wind-speed').addEventListener('input', (e) => {
        simState.windSpeed = parseFloat(e.target.value);
        document.getElementById('wind-speed-display').textContent = `${simState.windSpeed.toFixed(1)} m/s`;
        markScenarioDirty();
        if (isDailyMode) updateDailyDay();
        else renderAllLayers(false);
    });

    document.getElementById('sim-frp-mult').addEventListener('input', (e) => {
        simState.frpMult = parseFloat(e.target.value);
        document.getElementById('frp-mult-display').textContent = simState.frpMult === 1 ? '1.0x (Normal)' : `${simState.frpMult.toFixed(1)}x`;
        markScenarioDirty();
        if (isDailyMode) updateDailyDay();
        else renderAllLayers(false);
    });

    // Tambah Titik Api via Klik Peta
    map.on('click', (e) => {
        const addMode = document.getElementById('add-fire-mode').checked;
        if (!addMode || isDailyMode) return;

        const newId = `HS-SIM-${hotspots.filter(h => !h.isDefault).length + 1}`;
        hotspots.push({
            id: newId,
            lat: e.latlng.lat,
            lng: e.latlng.lng,
            frp: 60.0,
            conf: 'Simulasi',
            land: 'Titik Sumber Hipotetis Pengguna',
            active: true,
            isDefault: false
        });
        renderSimHotspotList();
        markScenarioDirty();
        renderAllLayers(false);
        showToast(`Titik api ${newId} ditambahkan!`);
    });

    // Reset Simulasi
    document.getElementById('reset-sim-btn').addEventListener('click', () => {
        stopManualPlayback();
        hotspots = JSON.parse(JSON.stringify(initialHotspots)).map(h => Object.assign({ active: true, isDefault: true }, h));
        simState.windDir = 315;
        simState.windSpeed = 6.5;
        simState.frpMult = 1.0;
        savedScenario = null;
        scenarioHasUnsavedChanges = false;
        scenarioTimeStep = 0;

        document.getElementById('sim-wind-dir').value = 315;
        document.getElementById('wind-dir-display').textContent = `315° · ${getWindDescription(315)}`;
        document.getElementById('wind-direction-description').textContent =
            `${getWindDescription(315)}. Panah menunjukkan arah gerak asap.`;
        document.getElementById('sim-wind-speed').value = 6.5;
        document.getElementById('wind-speed-display').textContent = '6.5 m/s';
        document.getElementById('sim-frp-mult').value = 1.0;
        document.getElementById('frp-mult-display').textContent = '1.0x (Normal)';
        document.getElementById('add-fire-mode').checked = false;
        document.getElementById('time-slider').value = 0;

        const st = document.getElementById('scenario-save-status');
        if (st) {
            st.textContent = 'Belum ada skenario tersimpan. Atur parameter lalu klik Simpan kondisi awal.';
            st.className = 'text-[11px] text-amber-200 leading-snug';
        }
        renderSimHotspotList();
        if (isDailyMode) updateDailyDay();
        else applySavedScenarioStep(0, false);
        showToast('Parameter simulasi dikembalikan ke data dasar.');
    });

    function focusFeatures(features, bounds, label, districtCode) {
        layerGroups.regionFocus.clearLayers();
        districtLabelsByCode.forEach((tooltip, code) => {
            const feature = districtFeaturesByCode.get(code);
            tooltip.setContent(feature.properties.WADMKC);
        });
        const selected = L.geoJSON({ type: 'FeatureCollection', features }, {
            pane: 'focusHaloPane',
            interactive: false,
            style: { color: '#291e25', weight: 8, opacity: 0.95, fillOpacity: 0 }
        });
        layerGroups.regionFocus.addLayer(selected);
        layerGroups.regionFocus.addLayer(L.geoJSON({ type: 'FeatureCollection', features }, {
            pane: 'focusPane',
            interactive: false,
            style: { color: '#f6b469', weight: 4, opacity: 1, fillColor: '#f6b469', fillOpacity: 0.08 }
        }));

        if (districtCode) {
            const feature = districtFeaturesByCode.get(districtCode);
            const tooltip = districtLabelsByCode.get(districtCode);
            if (districtLayerCheckbox.checked && tooltip) {
                tooltip.setContent(label);
            } else {
                addAdminLabel(layerGroups.regionFocus, feature.properties.label_point, label, 'admin-focus-label');
            }
        } else if (!parentLayerCheckbox.checked) {
            const feature = features[0];
            addAdminLabel(layerGroups.regionFocus, feature.properties.label_point, label.toUpperCase(), 'admin-focus-label');
        }

        map.fitBounds(bounds, { padding: [40, 40], maxZoom: districtCode ? 13 : 11 });
    }

    regionFilter.addEventListener('change', (e) => {
        const value = e.target.value;
        if (value === 'all_download') {
            layerGroups.regionFocus.clearLayers();
            const visibleRecords = dailyRecords.filter(recordMatchesCurrentRegion);
            fitAllHotspotBounds(visibleRecords);
            updateDistrictLayerVisibility();
            return;
        }
        if (value === 'all') {
            layerGroups.regionFocus.clearLayers();
            if (aoiBounds) map.fitBounds(aoiBounds, { padding: [36, 36], maxZoom: 11 });
            updateDistrictLayerVisibility();
            return;
        }
        if (value === 'kota_sorong' || value === 'kabupaten_sorong') {
            const code = value === 'kota_sorong' ? '96.71' : '96.01';
            const feature = parentFeaturesByCode.get(code);
            const bounds = parentBoundsByCode.get(code);
            if (feature && bounds) focusFeatures(
                [feature],
                bounds,
                feature.properties.display_name,
                null
            );
            return;
        }
        if (value.indexOf('district:') === 0) {
            const code = value.slice('district:'.length);
            const feature = districtFeaturesByCode.get(code);
            const bounds = districtBoundsByCode.get(code);
            if (!feature || !bounds) {
                setAdminStatus(districtStatus, 'Batas distrik untuk pilihan ini belum tersedia.', true);
                return;
            }
            const parentName = feature.properties.KDPKAB === '96.71' ? 'Kota Sorong' : 'Kabupaten Sorong';
            focusFeatures([feature], bounds, `Distrik ${feature.properties.WADMKC} · ${parentName}`, code);
            updateDistrictLayerVisibility();
        }
    });

    regionFilter.addEventListener('change', () => {
        if (isDailyMode) updateDailyDay();
        else {
            renderAllPeriodHotspots();
            if (firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
            updateOsmFacilityLayers();
        }
    });

    appModeSelect.addEventListener('change', () => {
        if (appModeSelect.value === 'daily') {
            setDailyMode(true);
        } else {
            stopDailyPlayback();
            stopHysplitAnimPlayback();
            setDailyMode(false);
            const visibleRecords = renderAllPeriodHotspots();
            if (firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
        }
    });
    const showAllBtn = document.getElementById('show-all-hotspots-btn');
    if (showAllBtn) showAllBtn.addEventListener('click', () => {
        stopDailyPlayback();
        regionFilter.value = 'all_download';
        appModeSelect.value = 'manual';
        setDailyMode(false);
        hotspotTimeFilter.value = 'all';
        layerGroups.regionFocus.clearLayers();
        const visibleRecords = renderAllPeriodHotspots();
        if (firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
        fitAllHotspotBounds(visibleRecords);
        updateDistrictLayerVisibility();
    });
    document.getElementById('daily-prev-btn').addEventListener('click', () => {
        stopDailyPlayback();
        setDailyIndex(dailyCurrentIndex - 1);
    });
    document.getElementById('daily-next-btn').addEventListener('click', () => {
        stopDailyPlayback();
        setDailyIndex(dailyCurrentIndex + 1);
    });
    dailyPlayButton.addEventListener('click', startDailyPlayback);
    dailyDateSlider.addEventListener('input', e => {
        stopDailyPlayback();
        setDailyIndex(e.target.value);
    });
    dailyDatePicker.addEventListener('change', e => {
        stopDailyPlayback();
        const index = dailyDateIndex(e.target.value);
        if (index >= 0) setDailyIndex(index);
        else e.target.value = dailyDates[dailyCurrentIndex];
    });
    document.getElementById('daily-import-btn').addEventListener('click', () => {
        document.getElementById('daily-import-file').click();
    });
    document.getElementById('daily-import-file').addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const status = document.getElementById('daily-import-status');
        status.textContent = `Memeriksa ${file.name}…`;
        try {
            const text = await file.text();
            let digest = null;
            if (window.crypto && window.crypto.subtle && window.TextEncoder) {
                const bytes = new TextEncoder().encode(text);
                const hash = await window.crypto.subtle.digest('SHA-256', bytes);
                digest = Array.from(new Uint8Array(hash)).map(byte => byte.toString(16).padStart(2, '0')).join('');
            }
            if (digest && importedFileHashes.has(digest)) {
                status.textContent = `${file.name} sudah pernah diimpor; tidak ada rekaman yang ditambahkan.`;
                return;
            }
            const result = importFirmsCsv(text, file.name, true);
            if (digest) importedFileHashes.add(digest);
            dailySourceLabel = `${dailySourceLabel}; CSV ${file.name} (AOI Sorong)`;
            const aoiCount = dailyRecords.filter(record => record.parentCode).length;
            document.getElementById('daily-auto-source-status').textContent =
                `${aoiCount.toLocaleString('id-ID')} deteksi valid di dalam AOI Kota & Kab. Sorong (${dailyRecords.length.toLocaleString('id-ID')} total tersimpan).`;
            status.textContent = `${result.accepted.toLocaleString('id-ID')} rekaman baru di AOI Sorong; ${result.outsideAoi.toLocaleString('id-ID')} di luar AOI diabaikan; ${result.duplicates.toLocaleString('id-ID')} duplikat; ${result.outOfPeriod.toLocaleString('id-ID')} di luar periode.`;
            renderAllPeriodHotspots();
            if (!isDailyMode && firmsHotspotsToggle.checked) map.addLayer(layerGroups.firmsHotspots);
            updateDailyDay();
        } catch (error) {
            status.textContent = `Impor gagal: ${error.message}`;
            showToast(`Impor CSV gagal: ${error.message}`);
        } finally {
            e.target.value = '';
        }
    });
    async function buildDailyPdfReport() {
        const dateText = dailyDates[dailyCurrentIndex];
        const dayLabel = dailyDateLabel(dailyCurrentIndex);
        const dayRecords = recordsForDate(dateText);
        const visibleRecords = dayRecords.filter(recordMatchesCurrentRegion);
        const cityCount = dayRecords.filter(r => r.parentCode === '96.71').length;
        const countyCount = dayRecords.filter(r => r.parentCode === '96.01').length;
        const maxFrp = visibleRecords.reduce((m, r) => Math.max(m, optionalNumber(r.frp) || 0), 0);

        let wind = null;
        try {
            const wManifest = await getDailyWindManifest();
            wind = wManifest.records.find(r => r.date === dateText) || null;
        } catch (_) {}

        let hysplitInfo = null;
        let smokeHref = null;
        let smokeBoundsArr = [-1.90, 130.35, -0.45, 132.50];
        if (isHysplitAnimActive() && hysplitAnimFrames.length && hysplitAnimBounds) {
            const idx = Math.min(hysplitAnimFrames.length - 1, Math.round(hysplitAnimPos));
            const frame = hysplitAnimFrames[idx];
            if (frame && frame.img && frame.img.src) {
                smokeHref = frame.img.src;
                smokeBoundsArr = hysplitAnimBounds;
                hysplitInfo = { interval: `${frame.timeWit} WIT` };
            }
        }
        if (!smokeHref) {
            try {
                const hManifest = await getHysplitManifest();
                if (hManifest && hManifest.rasters) {
                    const dayRasters = hManifest.rasters.filter(r => r.date === dateText);
                    const selInterval = document.getElementById('daily-hysplit-time').value;
                    hysplitInfo = dayRasters.find(r => (r.interval || 'harian') === selInterval) || dayRasters[0] || null;
                    if (hysplitInfo) {
                        const baseHref = window.location.href.replace(/[^/]*$/, '');
                        smokeHref = `${baseHref}data/harian/hysplit/${hysplitInfo.file}`;
                        smokeBoundsArr = hysplitInfo.bounds;
                    }
                }
            } catch (_) {}
        }

        // Jika bukan HYSPLIT atau tidak ada raster, coba tangkap kanvas simulasi jika aman
        if (!smokeHref && dailySmokeOverlay && dailySmokeOverlay._canvas) {
            try {
                smokeHref = dailySmokeOverlay._canvas.toDataURL('image/png');
            } catch (_) {}
        }

        // Hitung paparan distrik & fasilitas untuk tabel laporan
        const windState = wind
            ? { windDir: wind.directionTowardDeg, windSpeed: wind.speedMps, frpMult: 1, plumeOpacity: 0.7 }
            : null;
        const exposedDistricts = [];
        let totalExposedPop = 0;
        let maxDistrictScore = 0;
        const exposureTierPop = { high: 0, medium: 0, low: 0 };
        const exposureTierDist = { high: 0, medium: 0, low: 0 };
        const activeSampler = dailyExposureSampler;
        if (activeSampler || (visibleRecords.length && windState)) {
            districtFeaturesByCode.forEach((feature, code) => {
                if (!districtMatchesCurrentRegion(code, feature)) return;
                const pt = feature.properties.label_point;
                const score = activeSampler ? activeSampler(pt[0], pt[1]) : plumeContributionAtPoint(pt[0], pt[1], visibleRecords, windState, 1);
                if (score > maxDistrictScore) maxDistrictScore = score;
                const pop = popByDistrictCode.get(code) || 0;
                let ratio = 0;
                let tier = null;
                if (score > 140) { ratio = 0.65; tier = 'high'; }
                else if (score > 45) { ratio = 0.30; tier = 'medium'; }
                else if (score > 15) { ratio = 0.10; tier = 'low'; }
                const exp = Math.round(pop * ratio);
                if (exp > 0) {
                    totalExposedPop += exp;
                    if (tier) {
                        exposureTierPop[tier] += exp;
                        exposureTierDist[tier] += 1;
                    }
                    exposedDistricts.push({
                        name: feature.properties.WADMKC,
                        parent: feature.properties.KDPKAB === '96.71' ? 'Kota Sorong' : 'Kab. Sorong',
                        pop,
                        exp,
                        score: Math.round(score)
                    });
                }
            });
            exposedDistricts.sort((a, b) => b.exp - a.exp);
        }

        // Hitung rincian fasilitas terdampak per kategori & contoh nama lokasi
        const facBreakdown = { school: 0, health: 0, airport: 0, port: 0, settlement: 0 };
        const notableAffectedFacilities = [];
        const facPriority = { airport: 1, health: 2, port: 3, school: 4, settlement: 5 };
        const facThreshold = activeSampler ? 15 : 45;
        if (activeSampler || (visibleRecords.length && windState)) {
            osmFacilityFeatures.forEach(feature => {
                const props = feature.properties || {};
                if (!facilityMatchesCurrentRegion(props)) return;
                const pt = getFeatureRepresentativePoint(feature);
                if (!pt) return;
                const score = activeSampler ? activeSampler(pt[0], pt[1]) : plumeContributionAtPoint(pt[0], pt[1], visibleRecords, windState, 1);
                if (score > facThreshold) {
                    const cat = props.category;
                    if (Object.prototype.hasOwnProperty.call(facBreakdown, cat)) facBreakdown[cat]++;
                    if (props.name || (props.osm_ids && props.osm_ids.length)) {
                        notableAffectedFacilities.push({
                            name: props.name || `${props.category_label || cat}`,
                            id: (props.osm_ids && props.osm_ids.length) ? props.osm_ids[0] : '-',
                            catLabel: props.category_label || cat,
                            priority: facPriority[cat] || 9,
                            score
                        });
                    }
                }
            });
            notableAffectedFacilities.sort((a, b) => (a.priority - b.priority) || (b.score - a.score));
        }
        const totalExposedFacComputed = Object.values(facBreakdown).reduce((s, n) => s + n, 0);

        const exposedPopText = document.getElementById('daily-exposed-pop').textContent || `${totalExposedPop.toLocaleString('id-ID')} jiwa`;
        const exposedFacText = document.getElementById('daily-exposed-fac').textContent || `${totalExposedFacComputed.toLocaleString('id-ID')} lokasi`;

        // Tentukan status & narasi sederhana untuk warga awam
        let statusLevel = 'AMAN / MINIMAL';
        let statusBg = '#f0fdf4';
        let statusBorder = '#16a34a';
        let statusColor = '#166534';
        let statusAdvice = [
            'Aktivitas luar ruangan dapat berjalan normal; tetap jaga kebersihan udara di sekitar lingkungan.',
            'Hindari membakar sampah atau membuka lahan dengan cara dibakar agar tidak memicu titik panas baru.',
            'Pantau pembaruan harian jika arah angin berubah atau muncul titik panas baru di sekitar Sorong.'
        ];
        if (totalExposedPop >= 25000 || maxDistrictScore > 140) {
            statusLevel = 'SIAGA · PERLU PERHATIAN';
            statusBg = '#fef2f2';
            statusBorder = '#dc2626';
            statusColor = '#991b1b';
            statusAdvice = [
                'Gunakan masker (dianjurkan masker medis atau KN95/N95 jika asap terasa pekat) saat beraktivitas di luar rumah.',
                'Tutup pintu, jendela, dan celah ventilasi rumah apabila bau asap mulai terasa menyengat di dalam ruangan.',
                'Kelompok rentan (anak-anak, lansia, ibu hamil, serta penderita asma/ISPA/jantung) sebaiknya mengurangi aktivitas luar ruang.',
                'Segera periksa ke puskesmas/RS terdekat jika mengalami batuk berat, sesak napas, atau iritasi mata, serta ikuti arahan BPBD/Dinas Kesehatan.'
            ];
        } else if (totalExposedPop > 0 || totalExposedFacComputed > 0) {
            statusLevel = 'WASPADA · PAPARAN RINGAN–SEDANG';
            statusBg = '#fffbeb';
            statusBorder = '#d97706';
            statusColor = '#92400e';
            statusAdvice = [
                'Kurangi aktivitas fisik berat di luar ruangan bila udara mulai tampak berkabut atau berbau asap.',
                'Siapkan masker dan perbanyak minum air putih, terutama bagi anak sekolah, lansia, dan penderita gangguan pernapasan.',
                'Pantau kondisi arah angin harian dan tutup ventilasi sementara saat kepulan asap melintas.'
            ];
        }

        const timeContext = (isHysplitAnimActive() && hysplitInfo && hysplitInfo.interval)
            ? `${dayLabel} pukul ${hysplitInfo.interval}`
            : dayLabel;
        const windPlainDesc = wind
            ? `Angin bertiup dengan kecepatan <b>${wind.speedMps.toFixed(1)} m/s</b> (${wind.speedMps < 2 ? 'pelan' : wind.speedMps < 5.5 ? 'sedang' : 'kencang'}) dan membawa sebaran asap ${getWindDescription(wind.directionTowardDeg).toLowerCase()}.`
            : 'Data arah dan kecepatan angin harian tidak tersedia untuk waktu ini.';
        const citizenSummary = (totalExposedPop > 0 || totalExposedFacComputed > 0)
            ? `Pada <b>${timeContext}</b> di wilayah <b>${currentRegionLabel()}</b>, model memperkirakan asap menjangkau area tempat tinggal sekitar <b>${exposedPopText}</b> serta <b>${exposedFacText}</b> fasilitas umum/permukiman. ${windPlainDesc}`
            : `Pada <b>${timeContext}</b> di wilayah <b>${currentRegionLabel()}</b>, tidak terdeteksi paparan asap signifikan di atas ambang sedang pada area permukiman maupun fasilitas umum. ${windPlainDesc}`;

        // Bangun Peta SVG Kartografis terfokus ke area kejadian & perkotaan Sorong (EPSG:4326 -> 640x330)
        const isCityFocus = regionFilter.value === 'kota_sorong';
        let minLng = isCityFocus ? 131.14 : 131.04;
        let maxLng = isCityFocus ? 131.48 : 131.76;
        let minLat = isCityFocus ? -1.03 : -1.26;
        let maxLat = isCityFocus ? -0.77 : -0.76;
        // Perluas sedikit bila ada titik panas di sekitar koridor Sorong–Klamono–Makbon
        visibleRecords.forEach(r => {
            if (!r.parentCode) return;
            if (r.lng >= 130.85 && r.lng <= 132.05 && r.lat >= -1.45 && r.lat <= -0.65) {
                if (r.lng - 0.06 < minLng) minLng = r.lng - 0.06;
                if (r.lng + 0.06 > maxLng) maxLng = r.lng + 0.06;
                if (r.lat - 0.05 < minLat) minLat = r.lat - 0.05;
                if (r.lat + 0.05 > maxLat) maxLat = r.lat + 0.05;
            }
        });
        const svgW = 640, svgH = 330;
        const projX = lng => ((lng - minLng) / (maxLng - minLng)) * svgW;
        const projY = lat => ((maxLat - lat) / (maxLat - minLat)) * svgH;

        // Sesuaikan tile peta dasar SVG dengan basemap yang sedang dipilih pengguna
        let basemapLabel = 'Dark Gray Canvas';
        let basemapTileTpl = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
        let basemapBg = '#1a2229';
        if (map.hasLayer(satelliteBasemap)) {
            basemapLabel = 'Citra Satelit (Esri)';
            basemapTileTpl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
            basemapBg = '#0f172a';
        } else if (map.hasLayer(streetBasemap)) {
            basemapLabel = 'Peta Jalan (Esri Street)';
            basemapTileTpl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
            basemapBg = '#e2e8f0';
        } else if (map.hasLayer(topoBasemap)) {
            basemapLabel = 'Topografi (Esri Topo)';
            basemapTileTpl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';
            basemapBg = '#e2e8f0';
        }
        const tileZ = isCityFocus ? 11 : 10;
        const nTiles = Math.pow(2, tileZ);
        const lng2tile = lon => Math.floor(((lon + 180) / 360) * nTiles);
        const lat2tile = lat => {
            const rad = (lat * Math.PI) / 180;
            return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * nTiles);
        };
        const tile2lng = x => (x / nTiles) * 360 - 180;
        const tile2lat = y => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / nTiles))) * 180) / Math.PI;
        const txMin = lng2tile(minLng), txMax = lng2tile(maxLng);
        const tyMin = lat2tile(maxLat), tyMax = lat2tile(minLat);
        let basemapTileSvg = '';
        for (let ty = tyMin; ty <= tyMax; ty++) {
            for (let tx = txMin; tx <= txMax; tx++) {
                const wT = tile2lng(tx), eT = tile2lng(tx + 1);
                const nT = tile2lat(ty), sT = tile2lat(ty + 1);
                const x = projX(wT), y = projY(nT);
                const w = projX(eT) - x, h = projY(sT) - y;
                const url = basemapTileTpl.replace('{z}', tileZ).replace('{y}', ty).replace('{x}', tx);
                basemapTileSvg += `<image href="${url}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(w + 0.6).toFixed(1)}" height="${(h + 0.6).toFixed(1)}" preserveAspectRatio="none"/>`;
            }
        }

        let polySvg = '';
        parentFeaturesByCode.forEach((feat, code) => {
            const fill = code === '96.71' ? 'rgba(196,181,253,0.16)' : 'rgba(163,177,138,0.12)';
            const stroke = code === '96.71' ? '#a78bfa' : '#84a98c';
            getPolygonRings(feat.geometry).forEach(rings => {
                const d = rings.map(ring =>
                    ring.map((pt, i) => `${i === 0 ? 'M' : 'L'}${projX(pt[0]).toFixed(1)},${projY(pt[1]).toFixed(1)}`).join(' ') + ' Z'
                ).join(' ');
                polySvg += `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`;
            });
        });
        let districtSvg = '';
        districtFeaturesByCode.forEach(feat => {
            getPolygonRings(feat.geometry).forEach(rings => {
                const d = rings.map(ring =>
                    ring.map((pt, i) => `${i === 0 ? 'M' : 'L'}${projX(pt[0]).toFixed(1)},${projY(pt[1]).toFixed(1)}`).join(' ') + ' Z'
                ).join(' ');
                districtSvg += `<path d="${d}" fill="none" stroke="rgba(226,232,240,0.28)" stroke-width="0.7" stroke-dasharray="2,2"/>`;
            });
        });

        let smokeImgSvg = '';
        if (smokeHref && (!hysplitInfo || (hysplitInfo.coverage !== 'full_zero' && hysplitInfo.coverage !== 'partial_zero'))) {
            const [sB, wB, nB, eB] = smokeBoundsArr;
            const x = projX(wB), y = projY(nB), w = projX(eB) - x, h = projY(sB) - y;
            smokeImgSvg = `<image href="${smokeHref}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" opacity="0.82" preserveAspectRatio="none"/>`;
        }

        const hsSvg = visibleRecords.map(r => {
            const cx = projX(r.lng), cy = projY(r.lat);
            if (cx < 0 || cx > svgW || cy < 0 || cy > svgH) return '';
            return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="#fb923c" stroke="#7c2d12" stroke-width="1.1"/>`;
        }).join('');

        const facLabelOffsets = [
            { dx: 7, dy: -6, anchor: 'start' },   // Bandara DEO
            { dx: -7, dy: -5, anchor: 'end' },    // Pelabuhan Laut Sorong
            { dx: -7, dy: 11, anchor: 'end' },    // RSUD Sele Be Solu
            { dx: 7, dy: 5, anchor: 'start' }     // RSUD Kab. Sorong
        ];
        const facSvg = vitalFacilities.slice(0, 4).map((f, idx) => {
            const cx = projX(f.lng), cy = projY(f.lat);
            if (cx < -10 || cx > svgW + 10 || cy < -10 || cy > svgH + 10) return '';
            const off = facLabelOffsets[idx] || { dx: 7, dy: 3, anchor: 'start' };
            const label = f.name.split('(')[0].trim().slice(0, 24);
            return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="#0f766e" stroke="#fef08a" stroke-width="1.3"/>
                    <text x="${(cx + off.dx).toFixed(1)}" y="${(cy + off.dy).toFixed(1)}" text-anchor="${off.anchor}" font-size="8.5" fill="#f8fafc" font-weight="700" style="paint-order:stroke;stroke:#0f172a;stroke-width:3px;stroke-linejoin:round">${label}</text>`;
        }).join('');

        const windDeg = wind ? wind.directionTowardDeg : 0;
        const windArrowSvg = wind ? `
            <g transform="translate(590, 52)">
                <circle r="22" fill="rgba(15,23,42,0.85)" stroke="#38bdf8" stroke-width="1.2"/>
                <g transform="rotate(${windDeg})">
                    <line x1="0" y1="12" x2="0" y2="-11" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/>
                    <polygon points="0,-15 -5,-7 5,-7" fill="#38bdf8"/>
                </g>
                <text y="34" text-anchor="middle" font-size="8.5" fill="#bae6fd" font-weight="700">${wind.speedMps.toFixed(1)} m/s</text>
            </g>` : '';

        const formatWitTime = utcStr => {
            const s = String(utcStr || '').padStart(4, '0');
            if (!/^\d{4}$/.test(s)) return '-';
            const totalMin = (parseInt(s.slice(0, 2), 10) + 9) * 60 + parseInt(s.slice(2, 4), 10);
            const hh = String(Math.floor((totalMin % 1440) / 60)).padStart(2, '0');
            const mm = String(totalMin % 60).padStart(2, '0');
            return `${hh}:${mm} WIT`;
        };
        const formatConfidence = c => {
            const v = String(c || '').trim().toLowerCase();
            if (v === 'h' || v === 'high') return 'Tinggi';
            if (v === 'n' || v === 'nominal') return 'Sedang';
            if (v === 'l' || v === 'low') return 'Rendah';
            return c || '-';
        };
        const topHotspots = visibleRecords.slice().sort((a, b) => (optionalNumber(b.frp) || 0) - (optionalNumber(a.frp) || 0)).slice(0, 6);
        const hotspotRows = topHotspots.length
            ? topHotspots.map((r, i) => `
                <tr>
                    <td>${i + 1}</td>
                    <td>${parentRegionName(r.parentCode)}</td>
                    <td style="font-family:monospace">${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}</td>
                    <td>${formatWitTime(r.acqTimeUtc)}</td>
                    <td><b>${r.frp != null ? r.frp.toFixed(1) : '-'}</b></td>
                    <td>${formatConfidence(r.confidence)}</td>
                </tr>`).join('')
            : '<tr><td colspan="6" style="text-align:center;color:#64748b">Tidak ada deteksi hotspot pada tanggal &amp; wilayah ini.</td></tr>';

        const districtRows = exposedDistricts.length
            ? exposedDistricts.slice(0, 5).map((d, i) => `
                <tr>
                    <td>${i + 1}</td>
                    <td>${d.name}</td>
                    <td>${d.parent}</td>
                    <td style="text-align:right">${d.pop.toLocaleString('id-ID')}</td>
                    <td style="text-align:right;font-weight:700;color:#994624">~${d.exp.toLocaleString('id-ID')} jiwa</td>
                </tr>`).join('')
            : '<tr><td colspan="5" style="text-align:center;color:#64748b">Tidak ada distrik di atas ambang paparan sedang pada tanggal ini.</td></tr>';

        const methodLabel = dailySmokeMethod.options[dailySmokeMethod.selectedIndex].text;
        const hysplitStatusTxt = hysplitInfo
            ? `Tersedia (${hysplitInfo.coverage === 'full' ? '24 jam penuh WIT' : hysplitInfo.coverage === 'full_zero' ? '24 jam penuh WIT · nilai nol valid' : 'cakupan parsial'})`
            : 'Belum tersedia';

        const facDetailTags = notableAffectedFacilities.length
            ? notableAffectedFacilities.slice(0, 6).map(f => `<span class="tag">${f.name} [${f.id}] <em>(${f.catLabel})</em></span>`).join('')
            : '<span style="color:#64748b;font-size:10px">Tidak ada fasilitas umum terdata yang berada di zona paparan sedang–tinggi pada waktu ini.</span>';
        const adviceHtml = statusAdvice.map(item => `<li>${item}</li>`).join('');

        // Analisis Dampak & Evaluasi Model sesuai KAK PjBL SIG 2026
        let durationSummary = hysplitInfo
            ? (hysplitInfo.coverage === 'full' ? 'Cakupan model 24 jam WIT (agregat harian)' : hysplitInfo.interval ? `Interval aktif ${hysplitInfo.interval} (model 3-jam WIT)` : 'Cakupan parsial harian')
            : 'Ilustrasi harian';
        if (isHysplitAnimActive() && hysplitAnimFrames.length && hysplitAnimBounds) {
            let exposedFrames = 0;
            for (const f of hysplitAnimFrames) {
                const fs = createRasterExposureSampler(f.img, hysplitAnimBounds);
                if (!fs) continue;
                let hit = false;
                districtFeaturesByCode.forEach((feat, code) => {
                    if (hit || !districtMatchesCurrentRegion(code, feat)) return;
                    const pt = feat.properties.label_point;
                    if (fs(pt[0], pt[1]) > 15) hit = true;
                });
                if (hit) exposedFrames++;
            }
            durationSummary = `${exposedFrames * 3} jam/hari (${exposedFrames} dari ${hysplitAnimFrames.length} interval 3-jam WIT)`;
        }
        const outsideCount = dayRecords.filter(r => !r.parentCode).length;
        const crossBoundaryText = (totalExposedPop > 0 && visibleRecords.length === 0)
            ? `<b>Terindikasi lintas batas wilayah:</b> ${visibleRecords.length} titik panas di ${currentRegionLabel()}, namun asap berasal dari sumber di luar batas wilayah ini (Kab. Sorong: ${countyCount} · luar AOI: ${outsideCount}) yang terbawa angin.`
            : (outsideCount > 0 || (cityCount > 0 && countyCount > 0))
                ? `<b>Potensi lintas batas:</b> Tercatat ${cityCount} deteksi di Kota Sorong, ${countyCount} di Kab. Sorong, dan ${outsideCount} di sekitar luar batas AOI yang berpotensi saling memengaruhi searah angin.`
                : '<b>Sebaran lokal:</b> Sumber titik panas dan sebaran asap relatif terkonsentrasi di dalam wilayah kajian.';
        const transportImpactText = (facBreakdown.airport > 0 || facBreakdown.port > 0)
            ? `Berpotensi mengganggu sektor transportasi: <b>${facBreakdown.airport} bandara</b> dan <b>${facBreakdown.port} pelabuhan</b> berada pada jalur asap sedang–tinggi (perhatikan jarak pandang).`
            : 'Bandara dan pelabuhan utama terpantau berada di luar zona paparan asap sedang–tinggi pada waktu ini.';

        const reportHtml = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<title>Laporan Analisis Karhutla Sorong - ${dateText}</title>
<style>
  @page { size: A4; margin: 11mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #2b211c; background: #fff9eb; font-size: 11px; line-height: 1.45; }
  .toolbar { background: #421e30; color: #fff4dd; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; }
  .toolbar button { background: #994624; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 700; cursor: pointer; font-size: 12px; }
  .page { max-width: 820px; margin: 0 auto; padding: 16px 20px; background: #fffdf7; }
  .kop { background: #421e30; color: #fff4dd; padding: 13px 16px; border-radius: 10px; border-bottom: 4px solid #df9f64; display: flex; justify-content: space-between; align-items: center; }
  .kop h1 { margin: 0; font-size: 15.5px; letter-spacing: .02em; }
  .kop p { margin: 3px 0 0; font-size: 10px; color: #f4cba5; }
  .badge { background: #5a2b3f; border: 1px solid #df9f64; padding: 5px 10px; border-radius: 6px; text-align: right; font-size: 10px; }
  .status-banner { margin-top: 12px; padding: 10px 13px; border-radius: 8px; border-left: 5px solid ${statusBorder}; background: ${statusBg}; break-inside: avoid; page-break-inside: avoid; }
  .status-pill { display: inline-block; font-size: 10px; font-weight: 800; color: #fff; background: ${statusBorder}; padding: 2px 8px; border-radius: 999px; letter-spacing: .03em; margin-bottom: 4px; }
  .status-banner p { margin: 3px 0 0; font-size: 10.8px; color: ${statusColor}; }
  .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; margin: 12px 0; break-inside: avoid; page-break-inside: avoid; }
  .kpi { background: #f4ebd7; border: 1px solid #cbbd9e; border-top: 3px solid #994624; border-radius: 8px; padding: 8px 10px; }
  .kpi .lbl { font-size: 9.5px; color: #69482e; font-weight: 600; }
  .kpi .val { font-size: 14.5px; font-weight: 700; color: #421e30; margin: 2px 0; }
  .kpi .sub { font-size: 9px; color: #583e36; }
  .section { margin-top: 13px; break-inside: avoid; page-break-inside: avoid; }
  .section h2 { font-size: 11.5px; color: #421e30; border-bottom: 2px solid #df9f64; padding-bottom: 3px; margin: 0 0 7px; text-transform: uppercase; letter-spacing: .04em; }
  .map-box { background: #1e242b; border: 1px solid #cbbd9e; border-radius: 8px; overflow: hidden; }
  .cols2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 10px; }
  th { background: #421e30; color: #fff4dd; text-align: left; padding: 5px 7px; font-weight: 600; }
  td { border-bottom: 1px solid #e3d5b9; padding: 4.5px 7px; }
  .fac-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 7px; margin-bottom: 8px; }
  .fac-box { background: #f8f3e8; border: 1px solid #d6c8ad; border-radius: 6px; padding: 6px 8px; text-align: center; }
  .fac-box .n { font-size: 13px; font-weight: 700; color: #421e30; }
  .fac-box .k { font-size: 9px; color: #69482e; }
  .tag-wrap { display: flex; flex-wrap: wrap; gap: 5px; }
  .tag { background: #efe4cf; border: 1px solid #d1bfa0; border-radius: 999px; padding: 2px 8px; font-size: 9.5px; color: #3b2d26; }
  .tag em { font-style: normal; color: #7c4d2b; }
  .advice-card { background: #f8f5ee; border: 1px solid #d6c8ad; border-radius: 8px; padding: 9px 12px; }
  .advice-card ul { margin: 4px 0 0; padding-left: 16px; }
  .advice-card li { margin-bottom: 3px; font-size: 10px; }
  .glossary { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 9.5px; background: #f4ebd7; border: 1px solid #cbbd9e; border-radius: 8px; padding: 9px 11px; }
  .note { background: #f4ebd7; border-left: 4px solid #994624; padding: 8px 11px; border-radius: 4px; font-size: 9.2px; color: #3b2d26; margin-top: 11px; break-inside: avoid; page-break-inside: avoid; }
  @media print {
    .toolbar { display: none !important; }
    body { background: #fff; }
    .page { padding: 0; max-width: none; }
  }
</style>
</head>
<body>
<div class="page">
  <div class="kop">
    <div>
      <h1>LAPORAN ANALISIS SEBARAN ASAP KARHUTLA HARIAN</h1>
      <p>Fokus Wilayah Kota &amp; Kabupaten Sorong, Papua Barat Daya · Kelompok 6 K-02 · GD4103 SIG ITB</p>
    </div>
    <div class="badge">
      <div><b>${timeContext}</b></div>
      <div>Wilayah: ${currentRegionLabel()}</div>
    </div>
  </div>

  <div class="status-banner">
    <div class="status-pill">${statusLevel}</div>
    <p>${citizenSummary}</p>
  </div>

  <div class="grid4">
    <div class="kpi">
      <div class="lbl">Titik Panas Satelit</div>
      <div class="val">${visibleRecords.length} deteksi</div>
      <div class="sub">Kota: ${cityCount} · Kab. Sorong: ${countyCount} · Max FRP: ${maxFrp.toFixed(1)}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Angin &amp; Arah Asap</div>
      <div class="val">${wind ? `${wind.speedMps.toFixed(1)} m/s` : 'N/A'}</div>
      <div class="sub">${wind ? `${getWindDescription(wind.directionTowardDeg)} (${wind.timeWit} WIT)` : 'Data angin tidak tersedia'}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Perkiraan Warga Terpapar</div>
      <div class="val">${exposedPopText}</div>
      <div class="sub">WorldPop 100m (2026) · irisan distrik (10%/30%/65%)</div>
    </div>
    <div class="kpi">
      <div class="lbl">Fasilitas &amp; permukiman dalam zona</div>
      <div class="val">${exposedFacText}</div>
      <div class="sub">Metode: ${methodLabel}</div>
    </div>
  </div>

  <div class="section">
    <h2>Peta Situasi Sebaran Asap &amp; Titik Panas (${timeContext})</h2>
    <div class="map-box">
      <svg viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block">
        <defs>
          <clipPath id="pdfMapClip"><rect width="${svgW}" height="${svgH}"/></clipPath>
          <linearGradient id="smokeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#fef08a"/>
            <stop offset="50%" stop-color="#f97316"/>
            <stop offset="100%" stop-color="#dc2626"/>
          </linearGradient>
        </defs>
        <rect width="${svgW}" height="${svgH}" fill="${basemapBg}"/>
        <g clip-path="url(#pdfMapClip)">
          ${basemapTileSvg}
          ${polySvg}
          ${districtSvg}
          ${smokeImgSvg}
          ${facSvg}
          ${hsSvg}
        </g>
        ${windArrowSvg}
        <g transform="translate(18, 22)">
          <rect x="-8" y="-12" width="152" height="66" rx="5" fill="rgba(15,23,42,0.85)" stroke="#475569"/>
          <circle cx="4" cy="0" r="3.5" fill="#fb923c" stroke="#7c2d12"/><text x="14" y="3" font-size="9" fill="#f8fafc">Titik Panas (Satelit)</text>
          <circle cx="4" cy="15" r="3.5" fill="#0f766e" stroke="#fef08a"/><text x="14" y="18" font-size="9" fill="#f8fafc">Objek Vital Sorong</text>
          <rect x="0" y="28" width="64" height="6" rx="2" fill="url(#smokeGrad)"/>
          <text x="0" y="44" font-size="8" fill="#cbd5e1">Asap: Tipis → Sedang → Pekat</text>
        </g>
        <text x="12" y="${svgH - 10}" font-size="8.5" fill="#f8fafc" style="paint-order:stroke;stroke:#0f172a;stroke-width:3px">Peta Dasar: ${basemapLabel} · Batas: BIG · HYSPLIT: ${hysplitStatusTxt}</text>
      </svg>
    </div>
  </div>

  <div class="section">
    <h2>Rincian Fasilitas Umum &amp; Permukiman di Jalur Asap</h2>
    <div class="fac-grid">
      <div class="fac-box"><div class="n">${facBreakdown.school}</div><div class="k">Pendidikan</div></div>
      <div class="fac-box"><div class="n">${facBreakdown.health}</div><div class="k">Kesehatan</div></div>
      <div class="fac-box"><div class="n">${facBreakdown.airport}</div><div class="k">Bandara</div></div>
      <div class="fac-box"><div class="n">${facBreakdown.port}</div><div class="k">Pelabuhan</div></div>
      <div class="fac-box"><div class="n">${facBreakdown.settlement}</div><div class="k">Permukiman</div></div>
    </div>
    <div class="tag-wrap">${facDetailTags}</div>
  </div>

  <div class="cols2 section">
    <div>
      <h2>Distrik Berpotensi Terpapar</h2>
      <table>
        <thead><tr><th>#</th><th>Distrik</th><th>Wilayah</th><th style="text-align:right">Total Penduduk</th><th style="text-align:right">Warga Terpapar</th></tr></thead>
        <tbody>${districtRows}</tbody>
      </table>
    </div>
    <div>
      <h2>Deteksi Titik Panas Tertinggi</h2>
      <table>
        <thead><tr><th>#</th><th>Wilayah</th><th>Koordinat</th><th>Jam (WIT)</th><th>Intensitas (MW)</th><th>Keyakinan</th></tr></thead>
        <tbody>${hotspotRows}</tbody>
      </table>
    </div>
  </div>

  <div class="section">
    <h2>Analisis Dampak &amp; Evaluasi Model (KAK PjBL SIG)</h2>
    <div class="cols2">
      <div class="advice-card">
        <b>1. Penduduk Terpapar per Tingkat Paparan:</b>
        <ul>
          <li><b>Tinggi (&gt;140 rel · ~65%):</b> ~${exposureTierPop.high.toLocaleString('id-ID')} jiwa (${exposureTierDist.high} distrik)</li>
          <li><b>Sedang (45–140 rel · ~30%):</b> ~${exposureTierPop.medium.toLocaleString('id-ID')} jiwa (${exposureTierDist.medium} distrik)</li>
          <li><b>Ringan (15–45 rel · ~10%):</b> ~${exposureTierPop.low.toLocaleString('id-ID')} jiwa (${exposureTierDist.low} distrik)</li>
          <li><b>Durasi Paparan Harian:</b> ${durationSummary}</li>
        </ul>
      </div>
      <div class="advice-card">
        <b>2. Lintas Batas, Transportasi &amp; Validasi Data:</b>
        <ul>
          <li>${crossBoundaryText}</li>
          <li>${transportImpactText}</li>
          <li><b>Validasi &amp; Keterbatasan Papua:</b> Karena stasiun pemantau PM2.5/ISPU permukaan di Papua Barat Daya terbatas, validasi mengandalkan referensi aerosol satelit (MODIS MAIAC AOD) dan reanalisis angin ERA5/GDAS1 (1°).</li>
        </ul>
      </div>
    </div>
  </div>

  <div class="cols2 section">
    <div class="advice-card">
      <h2 style="margin-bottom:5px">Panduan Praktis untuk Warga</h2>
      <ul>${adviceHtml}</ul>
    </div>
    <div class="glossary">
      <div><b>Titik Panas (Hotspot):</b> Lokasi panas di permukaan bumi yang terdeteksi satelit sebagai indikasi awal kebakaran lahan/hutan.</div>
      <div><b>FRP (Intensitas Panas):</b> Ukuran energi panas api (MW); makin tinggi nilainya, makin kuat potensi asap yang dihasilkan.</div>
      <div><b>Panah Angin (Peta):</b> Menunjukkan arah tujuan pergerakan asap terbawa angin (kecepatan dalam meter/detik).</div>
      <div><b>Perkiraan Paparan:</b> Estimasi jumlah warga di jalur sebaran asap model, bukan hasil ukur langsung sensor udara lapangan.</div>
    </div>
  </div>

  <div class="note">
    <b>Catatan Metodologi &amp; Ketidakpastian:</b> Simulasi dispersi HYSPLIT NOAA memakai arsip meteorologi GDAS1 (1°), tinggi pelepasan 100 m AGL, durasi emisi 3 jam per titik VIIRS dalam AOI, dan <i>khmax</i> 72 jam. Nilai sebaran dan estimasi paparan bersifat <b>relatif</b> (bukan pengukuran PM2,5 absolut stasiun permukaan). Sumber data: NASA FIRMS VIIRS 375m, Open-Meteo ERA5, BIG RBI, dan WorldPop 100m.
  </div>
</div>
<script>
  window.addEventListener('load', () => { setTimeout(() => { window.print(); }, 350); });
</script>
</body>
</html>`;

        const cleanReportHtml = reportHtml.replace(/<script>[\s\S]*?<\/script>/, '');
        let modalEl = document.getElementById('pdf-report-modal');
        if (!modalEl) {
            modalEl = document.createElement('div');
            modalEl.id = 'pdf-report-modal';
            modalEl.className = 'fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4';
            modalEl.innerHTML = `
                <div class="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full h-[88vh] flex flex-col shadow-2xl overflow-hidden">
                    <div class="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-[#421e30]">
                        <span class="text-xs font-bold text-[#fff4dd]">Pratinjau Laporan Analisis Harian (Siap Cetak / Simpan PDF)</span>
                        <div class="flex items-center gap-2">
                            <button id="pdf-report-print-btn" type="button" class="px-3 py-1.5 rounded-lg bg-[#994624] hover:bg-[#b2552d] text-white text-xs font-semibold">
                                <i class="fas fa-print mr-1"></i> Cetak / Simpan PDF
                            </button>
                            <button id="pdf-report-close-btn" type="button" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs">
                                Tutup
                            </button>
                        </div>
                    </div>
                    <iframe id="pdf-report-frame" class="flex-1 w-full bg-white border-0" title="Pratinjau Laporan PDF"></iframe>
                </div>
            `;
            document.body.appendChild(modalEl);
            document.getElementById('pdf-report-close-btn').addEventListener('click', () => {
                modalEl.classList.add('hidden');
            });
            document.getElementById('pdf-report-print-btn').addEventListener('click', () => {
                const fr = document.getElementById('pdf-report-frame');
                if (fr && fr.contentWindow) {
                    fr.contentWindow.focus();
                    fr.contentWindow.print();
                }
            });
        }
        modalEl.classList.remove('hidden');
        const frame = document.getElementById('pdf-report-frame');
        frame.srcdoc = cleanReportHtml;
    }

    document.getElementById('daily-report-pdf-btn').addEventListener('click', buildDailyPdfReport);

    document.getElementById('daily-export-btn').addEventListener('click', () => {
        const dateText = dailyDates[dailyCurrentIndex];
        const features = recordsForDate(dateText).filter(recordMatchesCurrentRegion).map(record => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [record.lng, record.lat] },
            properties: {
                tanggal_wit: record.witDate,
                tanggal_akuisisi_utc: record.acqDateUtc,
                waktu_akuisisi_utc_hhmm: record.acqTimeUtc,
                wilayah_kode_big: record.parentCode,
                wilayah: parentRegionName(record.parentCode),
                distrik_kode_big: record.districtCode,
                satellite: record.satellite || null,
                instrument: record.instrument || null,
                version: record.version || null,
                brightness: record.brightness,
                bright_t31: record.brightT31,
                scan: record.scan,
                track: record.track,
                daynight: record.daynight || null,
                frp: record.frp,
                satuan_frp: 'tidak tercatat di metadata lokal',
                confidence: record.confidence || null,
                sumber: record.sourceLabel
            }
        }));
        if (!features.length) return;
        const collection = {
            type: 'FeatureCollection',
            name: `Hotspot FIRMS ${dateText} WIT`,
            features
        };
        const blob = new Blob([JSON.stringify(collection, null, 2)], { type: 'application/geo+json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        const region = regionFilter.value.replace(/[^a-z0-9-]+/gi, '_');
        anchor.href = url;
        anchor.download = `hotspot_firms_${dateText}_${region}.geojson`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
    });

    const focusAoiBtn = document.getElementById('focus-aoi-btn');
    if (focusAoiBtn) focusAoiBtn.addEventListener('click', () => {
        if (!aoiBounds) {
            setAdminStatus(parentStatus, 'Batas administrasi belum tersedia.', true);
            return;
        }
        regionFilter.value = 'all';
        layerGroups.regionFocus.clearLayers();
        updateDistrictLayerVisibility();
        map.fitBounds(aoiBounds, { padding: [36, 36], maxZoom: 11 });
        if (isDailyMode) updateDailyDay();
        else renderAllPeriodHotspots();
    });

    // Time-Slider & Play Animation (Hari 1-6 konsisten berbasis skenario tersimpan)
    const timeSlider = document.getElementById('time-slider');
    timeSlider.min = 0;
    timeSlider.max = MANUAL_TOTAL_STEPS - 1;
    timeSlider.value = 0;

    function stopManualPlayback() {
        if (manualAnimationTimer !== null) {
            clearInterval(manualAnimationTimer);
            manualAnimationTimer = null;
        }
        document.getElementById('play-icon').className = 'fas fa-play text-xs ml-0.5';
    }

    function formatManualTimeLabel(stepIdx, sources, state, progress) {
        const day = Math.floor(stepIdx / 4) + 1;
        const hourStr = MANUAL_DAY_HOURS[stepIdx % 4];
        const dirText = `menuju ${getCompassLabel(state.windDir)} (${state.windDir}°)`;
        const reached = [];
        if (sources.length && districtFeaturesByCode.size > 0) {
            districtFeaturesByCode.forEach(feature => {
                const pt = feature.properties.label_point;
                const contrib = plumeContributionAtPoint(pt[0], pt[1], sources, state, progress);
                if (contrib > 25) reached.push({ name: feature.properties.WADMKC, c: contrib });
            });
            reached.sort((a, b) => b.c - a.c);
        }
        const reachText = reached.length
            ? ` · Menjangkau: ${reached.slice(0, 3).map(r => r.name).join(', ')}`
            : ' · Sekitar titik sumber';
        return `Hari ke-${day} • Pukul ${hourStr} WIT · ${dirText}${reachText}`;
    }

    function applySavedScenarioStep(stepFloat, useSaved = Boolean(savedScenario)) {
        scenarioTimeStep = Math.max(0, Math.min(MANUAL_TOTAL_STEPS - 1, stepFloat));
        const idx = Math.round(scenarioTimeStep);
        timeSlider.value = idx;
        manualPlumeProgress = stepToProgress(scenarioTimeStep);
        const activeSources = (useSaved && savedScenario) ? savedScenario.hotspots : getActiveDraftHotspots();
        const activeState = (useSaved && savedScenario)
            ? {
                windDir: savedScenario.windDir,
                windSpeed: savedScenario.windSpeed,
                frpMult: savedScenario.frpMult,
                plumeOpacity: simState.plumeOpacity
            }
            : simState;
        document.getElementById('time-label').textContent =
            formatManualTimeLabel(idx, activeSources, activeState, manualPlumeProgress);
        renderAllLayers(useSaved);
    }

    document.getElementById('save-scenario-btn').addEventListener('click', () => {
        const active = getActiveDraftHotspots();
        if (!active.length) {
            const st = document.getElementById('scenario-save-status');
            if (st) {
                st.textContent = 'Aktifkan minimal 1 titik api sebelum menyimpan kondisi awal.';
                st.className = 'text-[11px] text-red-300 font-semibold leading-snug';
            }
            showToast('Aktifkan minimal 1 titik api terlebih dahulu.');
            return;
        }
        stopManualPlayback();
        savedScenario = {
            hotspots: JSON.parse(JSON.stringify(active)),
            windDir: simState.windDir,
            windSpeed: simState.windSpeed,
            frpMult: simState.frpMult
        };
        scenarioHasUnsavedChanges = false;
        const summary = formatSavedSummary(savedScenario);
        const st = document.getElementById('scenario-save-status');
        if (st) {
            st.textContent = summary;
            st.className = 'text-[11px] text-emerald-300 font-semibold leading-snug';
        }
        applySavedScenarioStep(0, true);
        showToast('Kondisi awal skenario tersimpan (Hari 1 siap diputar).');
    });

    timeSlider.addEventListener('input', (e) => {
        stopManualPlayback();
        const idx = parseInt(e.target.value, 10) || 0;
        applySavedScenarioStep(idx, Boolean(savedScenario));
    });

    document.getElementById('manual-speed-select').addEventListener('change', (e) => {
        manualPlaybackSpeed = parseFloat(e.target.value) || 1;
    });

    document.getElementById('daily-speed-select').addEventListener('change', (e) => {
        dailyPlaybackSpeed = parseFloat(e.target.value) || 1;
    });

    document.getElementById('play-time-btn').addEventListener('click', () => {
        if (isDailyMode) return;
        if (!savedScenario) {
            const st = document.getElementById('scenario-save-status');
            if (st) {
                st.textContent = 'Simpan kondisi awal terlebih dahulu';
                st.className = 'text-[11px] text-orange-300 font-semibold leading-snug';
            }
            showToast('Simpan kondisi awal terlebih dahulu');
            return;
        }
        const icon = document.getElementById('play-icon');
        if (manualAnimationTimer !== null) {
            stopManualPlayback();
        } else {
            if (scenarioTimeStep >= MANUAL_TOTAL_STEPS - 1) {
                applySavedScenarioStep(0, true);
            }
            let lastTs = performance.now();
            icon.className = 'fas fa-pause text-xs';
            manualAnimationTimer = setInterval(() => {
                const now = performance.now();
                const dt = Math.min(0.1, (now - lastTs) / 1000);
                lastTs = now;
                const nextStep = scenarioTimeStep + dt * 2.2 * manualPlaybackSpeed;
                if (nextStep >= MANUAL_TOTAL_STEPS - 1) {
                    applySavedScenarioStep(MANUAL_TOTAL_STEPS - 1, true);
                    stopManualPlayback();
                    return;
                }
                applySavedScenarioStep(nextStep, true);
            }, 60);
        }
    });

    // Export geometri poligon ilustratif ke GeoJSON.
    document.getElementById('export-geojson-btn').addEventListener('click', () => {
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(currentPlumeGeoJSON, null, 2));
        const downloadAnchor = document.createElement('a');
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", `skenario_ilustratif_sorong_${Date.now()}.geojson`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        showToast('File GeoJSON poligon skenario ilustratif berhasil diunduh.');
    });

    // Modal Metodologi & Acuan PM2,5
    const modal = document.getElementById('methodology-modal');
    document.getElementById('open-methodology-btn').addEventListener('click', () => modal.classList.remove('hidden'));
    document.getElementById('close-methodology-btn').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('close-methodology-btn-2').addEventListener('click', () => modal.classList.add('hidden'));

    const pm25Modal = document.getElementById('pm25-ref-modal');
    const openPm25Btn = document.getElementById('open-pm25-ref-btn');
    const closePm25Btn = document.getElementById('close-pm25-ref-btn');
    if (pm25Modal && openPm25Btn && closePm25Btn) {
        openPm25Btn.addEventListener('click', () => pm25Modal.classList.remove('hidden'));
        closePm25Btn.addEventListener('click', () => pm25Modal.classList.add('hidden'));
        pm25Modal.addEventListener('click', e => {
            if (e.target === pm25Modal) pm25Modal.classList.add('hidden');
        });
    }

    // Render Pertama Kali
    renderSimHotspotList();
    applySavedScenarioStep(0, false);
    if (appModeSelect.value === 'daily') {
        setDailyMode(true);
    }
});
