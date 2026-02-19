// analysis.js - Комплексный анализ библиотеки bybit-api
const fs = require('fs').promises;
const path = require('path');
const https = require('https');

class BybitAPIAnalyzer {
	constructor() {
		this.projectRoot = process.cwd();
		this.libraryPath = path.join(this.projectRoot, 'node_modules', 'bybit-api');
		this.resultsDir = path.join(this.projectRoot, 'analysis-results');
		this.timestamp = new Date().toISOString().replace(/[:.]/g, '-');
		
		// Базовые URL Bybit API
		this.apiEndpoints = {
			mainnet: 'https://api.bybit.com',
			testnet: 'https://api-testnet.bybit.com',
			mainnetEU: 'https://api.bybit.eu',
			testnetEU: 'https://api-testnet-eu.bybit.com'
		};
		
		// Выбранный endpoint
		this.currentEndpoint = this.apiEndpoints.mainnet;
		
		// Статистика
		this.stats = {
			totalRequests: 0,
			successfulRequests: 0,
			failedRequests: 0,
			responseTimes: []
		};
		
		// Категории для умной паузы
		this.categoryDelays = {
			'market_data': 100,     // Частые запросы
			'orderbook': 150,       // Средняя частота
			'trades': 120,          // Средняя частота
			'klines': 100,          // Частые запросы
			'instruments': 300,     // Редкие запросы
			'funding': 500,         // Очень редкие
			'other': 200            // По умолчанию
		};
	}

	// Улучшенный HTTP-запрос с базовой обработкой ошибок
	async makeAPIRequest(endpoint, params = {}, options = {}) {
		this.stats.totalRequests++;
		const startTime = Date.now();
		
		return new Promise((resolve, reject) => {
			const url = new URL(`${this.currentEndpoint}${endpoint}`);
			
			// Добавляем параметры запроса
			Object.keys(params).forEach(key => {
				if (params[key] !== undefined && params[key] !== null) {
					url.searchParams.append(key, params[key]);
				}
			});
			
			const reqOptions = {
				method: options.method || 'GET',
				headers: {
					'User-Agent': 'Bybit-API-Analyzer/2.0',
					'Accept': 'application/json',
					...options.headers
				},
				timeout: options.timeout || 10000
			};
			
			const req = https.request(url, reqOptions, (res) => {
				let data = '';
				
				res.on('data', (chunk) => {
					data += chunk;
				});
				
				res.on('end', () => {
					const duration = Date.now() - startTime;
					this.stats.responseTimes.push(duration);
					
					try {
						const parsed = data ? JSON.parse(data) : {};
						const response = {
							status: res.statusCode,
							headers: res.headers,
							data: parsed,
							duration,
							timestamp: new Date().toISOString(),
							url: url.toString()
						};
						
						if (res.statusCode === 200 && parsed.retCode === 0) {
							this.stats.successfulRequests++;
						} else {
							this.stats.failedRequests++;
						}
						
						resolve(response);
					} catch (e) {
						this.stats.failedRequests++;
						resolve({
							status: res.statusCode,
							headers: res.headers,
							data: data,
							parseError: e.message,
							duration,
							timestamp: new Date().toISOString(),
							url: url.toString()
						});
					}
				});
			});
			
			req.on('error', (error) => {
				this.stats.failedRequests++;
				error.url = url.toString();
				reject(error);
			});
			
			req.on('timeout', () => {
				req.destroy();
				const error = new Error(`Request timeout after ${reqOptions.timeout}ms`);
				error.url = url.toString();
				reject(error);
			});
			
			req.end();
		});
	}

	// 1. Проверка доступности API
	async testAPIEndpoints() {
		console.log('🌐 Проверка доступности API Bybit...');
		
		const results = {};
		const workingEndpoints = [];
		
		for (const [name, endpoint] of Object.entries(this.apiEndpoints)) {
			console.log(`   Проверка ${name} (${endpoint})...`);
			
			try {
				const response = await this.makeAPIRequest('/v5/market/time', {}, { timeout: 5000 });
				
				if (response.status === 200 && response.data?.retCode === 0) {
					results[name] = {
						success: true,
						status: response.status,
						duration: response.duration,
						data: response.data
					};
					
					workingEndpoints.push({ name, endpoint });
					console.log(`   ✅ ${name}: Доступен (${response.duration}ms)`);
				} else {
					results[name] = {
						success: false,
						status: response.status,
						error: `HTTP ${response.status}`
					};
					console.log(`   ❌ ${name}: Ответ ${response.status}`);
				}
				
			} catch (error) {
				results[name] = {
					success: false,
					error: error.message
				};
				console.log(`   ❌ ${name}: ${error.message}`);
			}
			
			await this.sleep(200);
		}
		
		// Выбираем рабочий эндпоинт
		if (workingEndpoints.length > 0) {
			// Приоритет: mainnet > testnet > другие
			let selected = workingEndpoints.find(e => e.name === 'mainnet') || 
						  workingEndpoints.find(e => e.name === 'testnet') || 
						  workingEndpoints[0];
			
			this.currentEndpoint = selected.endpoint;
			console.log(`\n🎯 Используем endpoint: ${selected.name} (${this.currentEndpoint})`);
			return results;
		}
		
		console.log('\n⚠️  Все эндпоинты недоступны');
		return false;
	}

	// 2. Полный список публичных эндпоинтов с категориями
	async getPublicEndpointsList() {
		console.log('\n📋 Получение полного списка публичных эндпоинтов...');
		
		const publicEndpoints = [
		// ========== ВРЕМЯ И СТАТУС ==========
		{ name: 'getServerTime', endpoint: '/v5/market/time', params: {}, description: 'Server Time', category: 'system', priority: 1 },
		{ name: 'getSystemStatus', endpoint: '/v5/public/time', params: {}, description: 'System Status', category: 'system', priority: 2 },
		
		// ========== СТАКАН ОРДЕРОВ (ORDERBOOK) ==========
		{ name: 'getOrderbook_spot_btc', endpoint: '/v5/market/orderbook', params: { category: 'spot', symbol: 'BTCUSDT', limit: 50 }, description: 'Spot Orderbook BTC', category: 'orderbook', priority: 1 },
		{ name: 'getOrderbook_spot_eth', endpoint: '/v5/market/orderbook', params: { category: 'spot', symbol: 'ETHUSDT', limit: 50 }, description: 'Spot Orderbook ETH', category: 'orderbook', priority: 1 },
		{ name: 'getOrderbook_linear_btc', endpoint: '/v5/market/orderbook', params: { category: 'linear', symbol: 'BTCUSDT', limit: 50 }, description: 'Linear Orderbook BTC', category: 'orderbook', priority: 1 },
		{ name: 'getOrderbook_inverse_btc', endpoint: '/v5/market/orderbook', params: { category: 'inverse', symbol: 'BTCUSD', limit: 50 }, description: 'Inverse Orderbook BTC', category: 'orderbook', priority: 2 },
		{ name: 'getRPIOrderbook', endpoint: '/v5/market/rpi_orderbook', params: { category: 'linear', symbol: 'BTCUSDT' }, description: 'RPI Orderbook', category: 'orderbook', priority: 3 },
		
		// ========== ИСТОРИЯ СДЕЛОК (TRADES) ==========
		{ name: 'getRecentTrades_spot_btc', endpoint: '/v5/market/recent-trade', params: { category: 'spot', symbol: 'BTCUSDT', limit: 100 }, description: 'Spot Recent Trades BTC', category: 'trades', priority: 1 },
		{ name: 'getRecentTrades_spot_eth', endpoint: '/v5/market/recent-trade', params: { category: 'spot', symbol: 'ETHUSDT', limit: 100 }, description: 'Spot Recent Trades ETH', category: 'trades', priority: 1 },
		{ name: 'getRecentTrades_linear_btc', endpoint: '/v5/market/recent-trade', params: { category: 'linear', symbol: 'BTCUSDT', limit: 100 }, description: 'Linear Recent Trades BTC', category: 'trades', priority: 1 },
		{ name: 'getRecentTrades_linear_eth', endpoint: '/v5/market/recent-trade', params: { category: 'linear', symbol: 'ETHUSDT', limit: 100 }, description: 'Linear Recent Trades ETH', category: 'trades', priority: 2 },
		
		// ========== СВЕЧИ (KLINES) ==========
		{ name: 'getKline_spot_btc_15m', endpoint: '/v5/market/kline', params: { category: 'spot', symbol: 'BTCUSDT', interval: '15' }, description: 'Spot Kline BTC 15m', category: 'klines', priority: 1 },
		{ name: 'getKline_spot_btc_1h', endpoint: '/v5/market/kline', params: { category: 'spot', symbol: 'BTCUSDT', interval: '60' }, description: 'Spot Kline BTC 1h', category: 'klines', priority: 1 },
		{ name: 'getKline_linear_btc_15m', endpoint: '/v5/market/kline', params: { category: 'linear', symbol: 'BTCUSDT', interval: '15' }, description: 'Linear Kline BTC 15m', category: 'klines', priority: 1 },
		{ name: 'getKline_inverse_btc_15m', endpoint: '/v5/market/kline', params: { category: 'inverse', symbol: 'BTCUSD', interval: '15' }, description: 'Inverse Kline BTC 15m', category: 'klines', priority: 2 },
		{ name: 'getKline_option_btc', endpoint: '/v5/market/kline', params: { category: 'option', symbol: 'BTC-30JUN23-30000-C', interval: '15' }, description: 'Option Kline BTC', category: 'klines', priority: 3 },
		
		{ name: 'getMarkPriceKline', endpoint: '/v5/market/mark-price-kline', params: { category: 'linear', symbol: 'BTCUSDT', interval: '15' }, description: 'Mark Price Kline', category: 'klines', priority: 2 },
		{ name: 'getIndexPriceKline', endpoint: '/v5/market/index-price-kline', params: { category: 'linear', symbol: 'BTCUSDT', interval: '15' }, description: 'Index Price Kline', category: 'klines', priority: 2 },
		{ name: 'getPremiumIndexKline', endpoint: '/v5/market/premium-index-price-kline', params: { category: 'linear', symbol: 'BTCUSDT', interval: '15' }, description: 'Premium Index Kline', category: 'klines', priority: 3 },
		
		// ========== ИНСТРУМЕНТЫ (INSTRUMENTS) ==========
		{ name: 'getInstrumentsInfo_spot', endpoint: '/v5/market/instruments-info', params: { category: 'spot' }, description: 'Spot Instruments', category: 'instruments', priority: 1 },
		{ name: 'getInstrumentsInfo_linear', endpoint: '/v5/market/instruments-info', params: { category: 'linear' }, description: 'Linear Instruments', category: 'instruments', priority: 1 },
		{ name: 'getInstrumentsInfo_inverse', endpoint: '/v5/market/instruments-info', params: { category: 'inverse' }, description: 'Inverse Instruments', category: 'instruments', priority: 2 },
		{ name: 'getInstrumentsInfo_option', endpoint: '/v5/market/instruments-info', params: { category: 'option' }, description: 'Option Instruments', category: 'instruments', priority: 3 },
		
		// ========== ТИКЕРЫ (TICKERS) ==========
		{ name: 'getTickers_spot', endpoint: '/v5/market/tickers', params: { category: 'spot' }, description: 'Spot Tickers', category: 'market_data', priority: 1 },
		{ name: 'getTickers_linear', endpoint: '/v5/market/tickers', params: { category: 'linear' }, description: 'Linear Tickers', category: 'market_data', priority: 1 },
		{ name: 'getTickers_inverse', endpoint: '/v5/market/tickers', params: { category: 'inverse' }, description: 'Inverse Tickers', category: 'market_data', priority: 2 },
		{ name: 'getTickers_option', endpoint: '/v5/market/tickers', params: { category: 'option', baseCoin: 'BTC' }, description: 'Option Tickers', category: 'market_data', priority: 3 },
		
		// ========== РЫНОЧНЫЕ СТАТИСТИКИ ==========
		{ name: 'getFundingRate', endpoint: '/v5/market/funding/history', params: { category: 'linear', symbol: 'BTCUSDT', limit: 1 }, description: 'Funding Rate', category: 'funding', priority: 2 },
		{ name: 'getOpenInterest', endpoint: '/v5/market/open-interest', params: { category: 'linear', symbol: 'BTCUSDT', intervalTime: '5min' }, description: 'Open Interest', category: 'market_data', priority: 2 },
		{ name: 'getHistoricalVolatility', endpoint: '/v5/market/historical-volatility', params: { category: 'option', baseCoin: 'BTC' }, description: 'Historical Volatility', category: 'market_data', priority: 3 },
		{ name: 'getInsurance', endpoint: '/v5/market/insurance', params: { coin: 'BTC' }, description: 'Insurance Fund', category: 'market_data', priority: 3 },
		{ name: 'getRiskLimit', endpoint: '/v5/market/risk-limit', params: { category: 'linear' }, description: 'Risk Limits', category: 'market_data', priority: 3 },
		{ name: 'getDeliveryPrice', endpoint: '/v5/market/delivery-price', params: { category: 'option' }, description: 'Delivery Price', category: 'market_data', priority: 3 },
		{ name: 'getLongShortRatio', endpoint: '/v5/market/account-ratio', params: { category: 'spot', symbol: 'BTCUSDT', period: '5min' }, description: 'Long Short Ratio', category: 'market_data', priority: 3 },
		{ name: 'getIndexPriceComponents', endpoint: '/v5/market/index-price-components', params: { category: 'linear', symbol: 'BTCUSDT' }, description: 'Index Components', category: 'market_data', priority: 3 },
		{ name: 'getPriceLimit', endpoint: '/v5/market/price-limit', params: { category: 'linear', symbol: 'BTCUSDT' }, description: 'Price Limits', category: 'market_data', priority: 3 },
		
		// ========== ДРУГИЕ ==========
		{ name: 'getEarnProducts', endpoint: '/v5/earn/product', params: { productType: 'simple' }, description: 'Earn Products', category: 'other', priority: 4 },
		{ name: 'getInstitutionalLendingProducts', endpoint: '/v5/ins-loan/product-infos', params: {}, description: 'Institutional Lending Products', category: 'other', priority: 4 },
		{ name: 'getVIPMarginData', endpoint: '/v5/spot-margin-trade/data', params: {}, description: 'VIP Margin Data', category: 'other', priority: 4 },
		{ name: 'getFiatTradingPairs', endpoint: '/v5/fiat/query-coin-list', params: {}, description: 'Fiat Trading Pairs', category: 'other', priority: 4 },
		{ name: 'getNFTTickers', endpoint: '/v5/market/nft/tickers', params: {}, description: 'NFT Tickers', category: 'other', priority: 4 }
		];
		
		console.log(`✅ Найдено ${publicEndpoints.length} публичных эндпоинтов`);
		
		// Сортируем по приоритету
		return publicEndpoints.sort((a, b) => a.priority - b.priority);
	}

	// 3. Тестирование публичных эндпоинтов с умными паузами
	async testPublicEndpoints(endpointsList) {
		console.log('\n🧪 Тестирование публичных эндпоинтов...');
		
		const testResults = {
			timestamp: this.timestamp,
			apiEndpoint: this.currentEndpoint,
			endpoints: [],
			summary: {
				totalTested: 0,
				successful: 0,
				failed: 0,
				byCategory: {}
			}
		};
		
		for (const [index, endpointInfo] of endpointsList.entries()) {
			const progress = `${index + 1}/${endpointsList.length}`;
			console.log(`\n[${progress}] ${endpointInfo.name} (${endpointInfo.category})`);
			
			const startTime = Date.now();
			
			try {
				const response = await this.makeAPIRequest(endpointInfo.endpoint, endpointInfo.params);
				const duration = Date.now() - startTime;
				
				const isSuccess = response.status === 200 && 
								 response.data && 
								 response.data.retCode === 0;
				
				const result = {
					name: endpointInfo.name,
					endpoint: endpointInfo.endpoint,
					description: endpointInfo.description,
					category: endpointInfo.category,
					priority: endpointInfo.priority,
					success: isSuccess,
					durationMs: duration,
					status: response.status,
					retCode: response.data?.retCode,
					retMsg: response.data?.retMsg,
					timestamp: new Date().toISOString()
				};
				
				if (isSuccess) {
					testResults.summary.successful++;
					console.log(`   ✅ УСПЕХ (${duration}ms)`);
					
					// Анализируем успешные ответы
					result.analysis = this.analyzeResponse(response.data);
					
					// Сохраняем сырые данные для важных категорий
					if (['orderbook', 'trades', 'klines'].includes(endpointInfo.category)) {
						await this.saveRawData(endpointInfo.name, response.data);
					}
					
				} else {
					testResults.summary.failed++;
					console.log(`   ⚠️  ОШИБКА: HTTP ${response.status}, API ${response.data?.retCode}`);
					result.error = `HTTP ${response.status}, API ${response.data?.retCode}: ${response.data?.retMsg}`;
				}
				
				testResults.endpoints.push(result);
				
			} catch (error) {
				const duration = Date.now() - startTime;
				testResults.summary.failed++;
				
				console.log(`   ❌ ОШИБКА: ${error.message}`);
				
				testResults.endpoints.push({
					name: endpointInfo.name,
					endpoint: endpointInfo.endpoint,
					description: endpointInfo.description,
					category: endpointInfo.category,
					priority: endpointInfo.priority,
					success: false,
					durationMs: duration,
					error: error.message,
					timestamp: new Date().toISOString()
				});
			}
			
			// Умная пауза между запросами
			const delay = this.calculateDynamicDelay(endpointInfo.category, index);
			if (index < endpointsList.length - 1) {
				await this.sleep(delay);
			}
		}
		
		testResults.summary.totalTested = endpointsList.length;
		
		// Группировка по категориям
		testResults.endpoints.forEach(result => {
			const category = result.category;
			testResults.summary.byCategory[category] = testResults.summary.byCategory[category] || { 
				total: 0, 
				success: 0,
				avgTime: 0,
				totalTime: 0
			};
			
			testResults.summary.byCategory[category].total++;
			testResults.summary.byCategory[category].totalTime += result.durationMs;
			
			if (result.success) {
				testResults.summary.byCategory[category].success++;
			}
		});
		
		// Рассчитываем среднее время по категориям
		Object.keys(testResults.summary.byCategory).forEach(category => {
			const stats = testResults.summary.byCategory[category];
			stats.avgTime = Math.round(stats.totalTime / stats.total);
			stats.successRate = Math.round((stats.success / stats.total) * 100);
		});
		
		// Сохраняем результаты
		await this.saveResults('endpoint-test-results.json', testResults);
		
		// Выводим сводку
		this.printTestSummary(testResults);
		
		return testResults;
	}

	// 4. Анализ библиотеки
	async analyzeLibrary() {
		console.log('\n📦 Анализ установленной библиотеки bybit-api...');
		
		try {
			const bybit = require('bybit-api');
			
			const analysis = {
				timestamp: this.timestamp,
				libraryVersion: this.getLibraryVersion(),
				exports: {},
				restClientMethods: [],
				tradingMethods: [],
				marketDataMethods: []
			};
			
			// Анализ экспортов
			for (const exportName in bybit) {
				if (bybit.hasOwnProperty(exportName)) {
					analysis.exports[exportName] = this.analyzeExport(bybit[exportName]);
				}
			}
			
			// Анализ RestClientV5
			if (bybit.RestClientV5) {
				const client = new bybit.RestClientV5({ testnet: false });
				const methods = this.extractClientMethods(client);
				
				analysis.restClientMethods = methods;
				
				// Группируем методы по назначению
				analysis.tradingMethods = methods.filter(m => 
					m.includes('order') || m.includes('trade') || m.includes('position') || m.includes('account')
				);
				
				analysis.marketDataMethods = methods.filter(m => 
					m.includes('Ticker') || m.includes('Kline') || m.includes('Orderbook') || m.includes('Trade')
				);
				
				// Детальный анализ ключевых методов
				analysis.keyMethods = {};
				const keyMethodNames = ['getKline', 'getOrderbook', 'getTickers', 'getRecentTrade'];
				
				keyMethodNames.forEach(methodName => {
					if (methods.includes(methodName)) {
						analysis.keyMethods[methodName] = {
							exists: true,
							implementation: this.getMethodSignature(client[methodName])
						};
					}
				});
			}
			
			// Сохраняем анализ
			await this.saveResults('library-analysis.json', analysis);
			
			console.log(`✅ Библиотека проанализирована`);
			console.log(`   Версия: ${analysis.libraryVersion}`);
			console.log(`   Экспортов: ${Object.keys(analysis.exports).length}`);
			console.log(`   Методов RestClientV5: ${analysis.restClientMethods.length}`);
			console.log(`   Торговых методов: ${analysis.tradingMethods.length}`);
			console.log(`   Market Data методов: ${analysis.marketDataMethods.length}`);
			
			return analysis;
			
		} catch (error) {
			console.error(`❌ Ошибка анализа библиотеки: ${error.message}`);
			return null;
		}
	}

	// 5. Создание комплексного отчета
	async createComprehensiveReport(apiTestResults, libraryAnalysis) {
		console.log('\n📋 Создание комплексного отчета...');
		
		const successfulTests = apiTestResults.endpoints.filter(r => r.success);
		const failedTests = apiTestResults.endpoints.filter(r => !r.success);
		
		const report = {
			timestamp: this.timestamp,
			analysisDate: new Date().toISOString(),
			
			// Статистика подключения
			connection: {
				apiEndpoint: apiTestResults.apiEndpoint,
				totalRequests: this.stats.totalRequests,
				successRate: this.calculateSuccessRate(),
				avgResponseTime: this.calculateAvgResponseTime()
			},
			
			// Результаты тестов
			testResults: {
				totalEndpoints: apiTestResults.summary.totalTested,
				successful: apiTestResults.summary.successful,
				failed: apiTestResults.summary.failed,
				successRate: Math.round((apiTestResults.summary.successful / apiTestResults.summary.totalTested) * 100),
				byCategory: apiTestResults.summary.byCategory
			},
			
			// Ключевые эндпоинты
			keyEndpoints: {
				orderbook: successfulTests.filter(e => e.category === 'orderbook').slice(0, 3),
				trades: successfulTests.filter(e => e.category === 'trades').slice(0, 2),
				klines: successfulTests.filter(e => e.category === 'klines').slice(0, 3),
				fastest: this.findFastestEndpoints(successfulTests, 3),
				slowest: this.findSlowestEndpoints(successfulTests, 3)
			},
			
			// Анализ библиотеки
			library: libraryAnalysis ? {
				version: libraryAnalysis.libraryVersion,
				totalMethods: libraryAnalysis.restClientMethods.length,
				tradingMethods: libraryAnalysis.tradingMethods,
				marketDataMethods: libraryAnalysis.marketDataMethods,
				keyMethods: libraryAnalysis.keyMethods
			} : null,
			
			// Рекомендации
			recommendations: this.generateRecommendations(apiTestResults, libraryAnalysis),
			
			// Технические детали
			technical: {
				nodeVersion: process.version,
				platform: process.platform,
				analysisDuration: 'N/A'
			}
		};
		
		// Сохраняем отчет
		await this.saveResults('comprehensive-report.json', report);
		
		// Выводим ключевую информацию
		this.printReportSummary(report);
		
		return report;
	}

	// Вспомогательные методы
	calculateDynamicDelay(category, requestIndex) {
		let delay = this.categoryDelays[category] || this.categoryDelays.other;
		
		// Каждые 10 запросов увеличиваем паузу для rate limiting
		if (requestIndex % 10 === 9) {
			delay *= 2;
		}
		
		// Для market data чаще, но с вариацией
		if (category === 'market_data' || category === 'klines') {
			delay += Math.random() * 50; // Добавляем случайность
		}
		
		return Math.min(delay, 1000); // Максимум 1 секунда
	}

	analyzeResponse(data) {
		if (!data || !data.result) return null;
		
		const result = data.result;
		const analysis = {
			type: typeof result,
			isArray: Array.isArray(result),
			hasRetCode: 'retCode' in data,
			hasRetMsg: 'retMsg' in data
		};
		
		if (Array.isArray(result)) {
			analysis.arrayLength = result.length;
			if (result.length > 0) {
				analysis.firstItemType = typeof result[0];
				analysis.sampleKeys = Object.keys(result[0]).slice(0, 5);
			}
		} else if (typeof result === 'object') {
			analysis.keys = Object.keys(result).slice(0, 10);
			analysis.totalKeys = Object.keys(result).length;
			
			// Для orderbook анализируем структуру
			if (result.b && result.a) {
				analysis.orderbook = {
					bidLevels: result.b?.length || 0,
					askLevels: result.a?.length || 0,
					hasTimestamp: !!result.ts
				};
			}
			
			// Для trades
			if (Array.isArray(result.list)) {
				analysis.trades = {
					count: result.list.length,
					hasPrice: result.list[0]?.price !== undefined,
					hasQuantity: result.list[0]?.size !== undefined
				};
			}
		}
		
		return analysis;
	}

	async saveRawData(endpointName, data) {
		try {
			const rawDir = path.join(this.resultsDir, 'raw-data');
			await fs.mkdir(rawDir, { recursive: true });
			
			const filename = `${endpointName}_${Date.now()}.json`;
			const filePath = path.join(rawDir, filename);
			
			await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
			
		} catch (error) {
			// Игнорируем ошибки сохранения сырых данных
		}
	}

	calculateSuccessRate() {
		if (this.stats.totalRequests === 0) return 0;
		return Math.round((this.stats.successfulRequests / this.stats.totalRequests) * 100);
	}

	calculateAvgResponseTime() {
		if (this.stats.responseTimes.length === 0) return 0;
		const total = this.stats.responseTimes.reduce((sum, time) => sum + time, 0);
		return Math.round(total / this.stats.responseTimes.length);
	}

	findFastestEndpoints(results, count = 5) {
		const successful = results.filter(r => r.success && r.durationMs);
		return successful
			.sort((a, b) => a.durationMs - b.durationMs)
			.slice(0, count)
			.map(e => ({
				name: e.name,
				category: e.category,
				time: e.durationMs
			}));
	}

	findSlowestEndpoints(results, count = 5) {
		const successful = results.filter(r => r.success && r.durationMs);
		return successful
			.sort((a, b) => b.durationMs - a.durationMs)
			.slice(0, count)
			.map(e => ({
				name: e.name,
				category: e.category,
				time: e.durationMs
			}));
	}

	getLibraryVersion() {
		try {
			const packagePath = path.join(this.libraryPath, 'package.json');
			const pkg = require(packagePath);
			return pkg.version || 'unknown';
		} catch (e) {
			return 'unknown';
		}
	}

	analyzeExport(exportValue) {
		return {
			type: typeof exportValue,
			isClass: typeof exportValue === 'function' && /^class\s/.test(Function.prototype.toString.call(exportValue)),
			isFunction: typeof exportValue === 'function'
		};
	}

	extractClientMethods(client) {
		try {
			return Object.getOwnPropertyNames(Object.getPrototypeOf(client))
				.filter(name => name !== 'constructor' && typeof client[name] === 'function');
		} catch (e) {
			return [];
		}
	}

	getMethodSignature(method) {
		try {
			return method.toString().substring(0, 150).replace(/\s+/g, ' ');
		} catch (e) {
			return 'unknown';
		}
	}

	generateRecommendations(testResults, libraryAnalysis) {
		const recommendations = [];
		const successRate = testResults.summary.successful / testResults.summary.totalTested;
		
		if (successRate > 0.8) {
			recommendations.push('🟢 Отличная доступность API. Можно расширять тестирование.');
			recommendations.push('   - Добавить тестирование приватных методов с API ключами');
			recommendations.push('   - Реализовать WebSocket подключение');
			recommendations.push('   - Протестировать разные символы и интервалы');
		} else if (successRate > 0.5) {
			recommendations.push('🟡 Умеренная доступность. Есть проблемы с некоторыми эндпоинтами.');
			recommendations.push('   - Проверить параметры для неудачных запросов');
			recommendations.push('   - Увеличить таймауты для медленных эндпоинтов');
			recommendations.push('   - Добавить retry логику для неудачных запросов');
		} else {
			recommendations.push('🔴 Низкая доступность. Требуется настройка.');
			recommendations.push('   - Проверить доступность Bybit в регионе');
			recommendations.push('   - Проверить параметры запросов');
			recommendations.push('   - Рассмотреть использование VPN');
		}
		
		// Рекомендации по категориям
		const categories = testResults.summary.byCategory;
		Object.entries(categories).forEach(([category, stats]) => {
			if (stats.total > 0 && stats.success / stats.total < 0.5) {
				recommendations.push(`⚠️  Низкая успешность в категории "${category}": ${Math.round(stats.success/stats.total*100)}%`);
			}
		});
		
		return recommendations;
	}

	printTestSummary(testResults) {
		console.log('\n' + '='.repeat(60));
		console.log('📊 СВОДКА ТЕСТИРОВАНИЯ');
		console.log('='.repeat(60));
		
		console.log(`\n📈 Общая статистика:`);
		console.log(`   Всего протестировано: ${testResults.summary.totalTested}`);
		console.log(`   Успешных: ${testResults.summary.successful}`);
		console.log(`   Неудачных: ${testResults.summary.failed}`);
		console.log(`   Успешность: ${Math.round((testResults.summary.successful / testResults.summary.totalTested) * 100)}%`);
		
		console.log(`\n📊 По категориям:`);
		Object.entries(testResults.summary.byCategory).forEach(([category, stats]) => {
			const successRate = Math.round((stats.success / stats.total) * 100);
			console.log(`   ${category}: ${stats.success}/${stats.total} (${successRate}%) - ${stats.avgTime}ms`);
		});
		
		// Самые быстрые и медленные
		const successful = testResults.endpoints.filter(e => e.success);
		if (successful.length > 0) {
			const fastest = successful.sort((a, b) => a.durationMs - b.durationMs).slice(0, 3);
			const slowest = successful.sort((a, b) => b.durationMs - a.durationMs).slice(0, 3);
			
			console.log(`\n⚡ Самые быстрые:`);
			fastest.forEach(e => {
				console.log(`   ${e.name}: ${e.durationMs}ms (${e.category})`);
			});
			
			console.log(`\n🐌 Самые медленные:`);
			slowest.forEach(e => {
				console.log(`   ${e.name}: ${e.durationMs}ms (${e.category})`);
			});
		}
	}

	printReportSummary(report) {
		console.log('\n📄 КЛЮЧЕВЫЕ РЕЗУЛЬТАТЫ');
		console.log('='.repeat(60));
		
		console.log(`\n🌐 Подключение:`);
		console.log(`   Endpoint: ${report.connection.apiEndpoint}`);
		console.log(`   Всего запросов: ${report.connection.totalRequests}`);
		console.log(`   Успешность запросов: ${report.connection.successRate}%`);
		console.log(`   Среднее время: ${report.connection.avgResponseTime}ms`);
		
		console.log(`\n🧪 Тестирование эндпоинтов:`);
		console.log(`   Успешность: ${report.testResults.successRate}% (${report.testResults.successful}/${report.testResults.totalEndpoints})`);
		
		console.log(`\n📦 Библиотека bybit-api:`);
		if (report.library) {
			console.log(`   Версия: ${report.library.version}`);
			console.log(`   Всего методов: ${report.library.totalMethods}`);
			console.log(`   Market Data методов: ${report.library.marketDataMethods.length}`);
			console.log(`   Торговых методов: ${report.library.tradingMethods.length}`);
		}
		
		console.log(`\n💡 Рекомендации:`);
		report.recommendations.forEach(rec => {
			console.log(`   ${rec}`);
		});
	}

	async saveResults(filename, data) {
		try {
			await fs.mkdir(this.resultsDir, { recursive: true });
			
			const filePath = path.join(this.resultsDir, filename);
			await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
			
			console.log(`💾 Сохранено: ${filePath}`);
			
		} catch (error) {
			console.error(`❌ Ошибка сохранения:`, error.message);
		}
	}

	sleep(ms) {
		return new Promise(resolve => setTimeout(resolve, ms));
	}

	// Главный метод
	async run() {
		console.log('🚀 Запуск анализа Bybit API\n');
		console.log('='.repeat(60));
		
		try {
			// 1. Проверяем доступность API
			const apiAvailability = await this.testAPIEndpoints();
			if (!apiAvailability) {
				console.log('\n❌ Не удалось подключиться к API Bybit');
				console.log('   Проверьте подключение к интернету и доступность bybit.com');
				return;
			}
			
			// 2. Получаем список эндпоинтов
			const endpoints = await this.getPublicEndpointsList();
			
			// 3. Тестируем эндпоинты
			const testResults = await this.testPublicEndpoints(endpoints);
			
			// 4. Анализируем библиотеку
			const libraryAnalysis = await this.analyzeLibrary();
			
			// 5. Создаем отчет
			await this.createComprehensiveReport(testResults, libraryAnalysis);
			
			console.log('\n' + '='.repeat(60));
			console.log('🎉 Анализ завершен успешно!');
			console.log(`📁 Результаты сохранены в: ${this.resultsDir}/`);
			console.log('\n📄 Файлы отчета:');
			console.log(`   - comprehensive-report.json (полный отчет)`);
			console.log(`   - endpoint-test-results.json (результаты тестов)`);
			console.log(`   - library-analysis.json (анализ библиотеки)`);
			console.log(`   - raw-data/ (сырые данные успешных запросов)`);
			
		} catch (error) {
			console.error('\n💥 Критическая ошибка:', error.message);
			console.error(error.stack);
		}
	}
}

// Запуск
if (require.main === module) {
	const analyzer = new BybitAPIAnalyzer();
	analyzer.run().catch(console.error);
}

module.exports = BybitAPIAnalyzer;
