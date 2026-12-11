import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:mobile_app/models/public_models.dart';
import 'package:mobile_app/screens/discovery_screen.dart';
import 'package:mobile_app/services/location_service.dart';
import 'package:mobile_app/services/public_api_service.dart';
import 'package:mobile_app/theme/spinsense_theme.dart';
import 'package:mobile_app/widgets/branch_banner_image.dart';
import 'package:mobile_app/widgets/branch_map_pane.dart';

class _FakeLocationService implements LocationService {
  _FakeLocationService(this.result);
  final LocationLookupResult result;
  int calls = 0;

  @override
  Future<LocationLookupResult> requestForegroundLocation() async {
    calls += 1;
    return result;
  }

  @override
  Future<bool> openAppSettings() async => true;

  @override
  Future<bool> openLocationSettings() async => true;
}

class _BlankMemoryTileProvider extends TileProvider {
  static final Uint8List _transparentPng = Uint8List.fromList(<int>[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
  ]);

  @override
  ImageProvider getImage(TileCoordinates coordinates, TileLayer options) {
    return MemoryImage(_transparentPng);
  }
}

class _FailingAsyncImageProvider extends ImageProvider<_FailingAsyncImageProvider> {
  const _FailingAsyncImageProvider(this.coordinates);
  final TileCoordinates coordinates;

  @override
  Future<_FailingAsyncImageProvider> obtainKey(ImageConfiguration configuration) {
    return SynchronousFuture<_FailingAsyncImageProvider>(this);
  }

  @override
  ImageStreamCompleter loadImage(
    _FailingAsyncImageProvider key,
    ImageDecoderCallback decode,
  ) {
    return OneFrameImageStreamCompleter(
      Future<ImageInfo>.error(Exception('Tile server unreachable')),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is _FailingAsyncImageProvider && other.coordinates == coordinates;

  @override
  int get hashCode => coordinates.hashCode;
}

class _FailingTileProvider extends TileProvider {
  @override
  ImageProvider getImage(TileCoordinates coordinates, TileLayer options) {
    return _FailingAsyncImageProvider(coordinates);
  }
}

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  final multiOrgResponse = jsonEncode({
    'branches': [
      {
        'branch_id': 'b-klcc',
        'name': 'City Hub',
        'organization_id': 'org-a',
        'organization_name': 'Alpha Wash',
        'organization_logo_url': null,
        'city': 'Kuala Lumpur',
        'latitude': 3.1579,
        'longitude': 101.7116,
        'timezone': 'Asia/Kuala_Lumpur',
        'service_status': 'open',
        'open_now': true,
        'regular_open_now': true,
        'hours_status': 'open_regular_hours',
        'availability': {
          'washers_available': 2,
          'washers_total': 4,
          'dryers_available': 1,
          'dryers_total': 2,
          'washer_dryers_available': 1,
          'washer_dryers_total': 1,
          'total_available': 4,
          'total_machines': 7,
        },
      },
      {
        'branch_id': 'b-nocoord',
        'name': 'Subang Annex',
        'organization_id': 'org-b',
        'organization_name': 'Beta Suds',
        'organization_logo_url': null,
        'city': 'Subang Jaya',
        'latitude': null,
        'longitude': null,
        'timezone': 'Asia/Kuala_Lumpur',
        'service_status': 'open',
        'open_now': null,
        'regular_open_now': null,
        'hours_status': 'hours_unknown',
        'availability': {
          'washers_available': 1,
          'washers_total': 2,
          'dryers_available': 0,
          'dryers_total': 1,
          'washer_dryers_available': 0,
          'washer_dryers_total': 0,
          'total_available': 1,
          'total_machines': 3,
        },
      },
    ],
    'next_cursor': null,
  });

  MockClient twoPageClient() {
    return MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      final cursor = req.url.queryParameters['cursor'];
      if (cursor == null) {
        return http.Response(
          jsonEncode({
            'branches': [
              {
                'branch_id': 'far-branch',
                'name': 'Farther Branch',
                'organization_id': 'org-a',
                'organization_name': 'Alpha Wash',
                'latitude': 3.2500,
                'longitude': 101.8000,
                'timezone': 'Asia/Kuala_Lumpur',
                'service_status': 'open',
                'hours_status': 'open_regular_hours',
                'availability': {
                  'washers_available': 1,
                  'washers_total': 1,
                  'dryers_available': 0,
                  'dryers_total': 0,
                  'washer_dryers_available': 0,
                  'washer_dryers_total': 0,
                  'total_available': 1,
                  'total_machines': 1,
                },
              },
            ],
            'next_cursor': 'page-2',
          }),
          200,
        );
      }
      return http.Response(
        jsonEncode({
          'branches': [
            {
              'branch_id': 'near-branch',
              'name': 'Nearest Later Page Branch',
              'organization_id': 'org-b',
              'organization_name': 'Beta Suds',
              'latitude': 3.0570,
              'longitude': 101.5545,
              'timezone': 'Asia/Kuala_Lumpur',
              'service_status': 'open',
              'hours_status': 'open_regular_hours',
              'availability': {
                'washers_available': 2,
                'washers_total': 2,
                'dryers_available': 0,
                'dryers_total': 0,
                'washer_dryers_available': 0,
                'washer_dryers_total': 0,
                'total_available': 2,
                'total_machines': 2,
              },
            },
          ],
          'next_cursor': null,
        }),
        200,
      );
    });
  }

  testWidgets('renders multiple orgs, initials fallback, missing coordinates, OSM attribution, and no eager GPS', (
    tester,
  ) async {
    final location = _FakeLocationService(
      const LocationLookupResult(outcome: LocationOutcome.denied),
    );
    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response(
          jsonEncode({
            'organizations': [
              {'id': 'org-a', 'name': 'Alpha Wash'},
              {'id': 'org-b', 'name': 'Beta Suds'},
            ],
          }),
          200,
        );
      }
      return http.Response(multiOrgResponse, 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          locationService: location,
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(location.calls, 0);
    expect(find.text('City Hub'), findsOneWidget);
    expect(find.text('Alpha Wash'), findsOneWidget);
    expect(find.text('AW'), findsAtLeastNWidgets(1));
    expect(find.text('Subang Annex'), findsOneWidget);
    expect(find.text('No map pin'), findsOneWidget);
    expect(find.text('© OpenStreetMap contributors'), findsOneWidget);
  });

  testWidgets('shows non-blocking tile failure notice while keeping list visible', (
    tester,
  ) async {
    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response(multiOrgResponse, 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _FailingTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.text('Map tiles failed to load. You can still browse all branches from the list.'),
      findsOneWidget,
    );
    expect(find.text('City Hub'), findsOneWidget);
    expect(find.text('Subang Annex'), findsOneWidget);
  });

  testWidgets('Near me handles permission denial cleanly while retaining list', (
    tester,
  ) async {
    final deniedLocation = _FakeLocationService(
      const LocationLookupResult(
        outcome: LocationOutcome.denied,
        message: 'Location permission declined.',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(
            baseUrl: 'https://x.test',
            client: twoPageClient(),
          ),
          locationService: deniedLocation,
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Near me'));
    await tester.pumpAndSettle();

    expect(find.text('Location permission declined.'), findsOneWidget);
    expect(find.text('Farther Branch'), findsOneWidget);
  });

  testWidgets('Near me loads remaining pages before marking and sorting nearest branch', (
    tester,
  ) async {
    final grantedLocation = _FakeLocationService(
      const LocationLookupResult(
        outcome: LocationOutcome.granted,
        coordinates: CustomerCoordinates(latitude: 3.0565, longitude: 101.5540),
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(
            baseUrl: 'https://x.test',
            client: twoPageClient(),
          ),
          locationService: grantedLocation,
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Near me'));
    await tester.pumpAndSettle();

    expect(find.text('Nearest Later Page Branch'), findsOneWidget);
    expect(find.textContaining('Nearest ('), findsOneWidget);
  });

  testWidgets('keeps request failure distinct from empty directory and supports Clear filters', (
    tester,
  ) async {
    var failRequests = true;
    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      if (failRequests) {
        return http.Response('{"detail": "Database down"}', 503);
      }
      if (req.url.queryParameters['q'] == 'Unmatched') {
        return http.Response('{"branches": [], "next_cursor": null}', 200);
      }
      return http.Response(multiOrgResponse, 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Database down'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);

    failRequests = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('City Hub'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'Unmatched');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    expect(
      find.text('No branches match the current search or filters.'),
      findsNWidgets(2),
    );
    await tester.tap(find.widgetWithText(OutlinedButton, 'Clear filters'));
    await tester.pumpAndSettle();

    expect(find.text('City Hub'), findsOneWidget);
  });

  testWidgets('shows honest empty-directory banner on mobile Map pane when zero branches are published', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response('{"branches": [], "next_cursor": null}', 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Map'));
    await tester.pumpAndSettle();

    expect(
      find.text('No laundromat branches are published right now.'),
      findsOneWidget,
    );
    expect(find.text('View list'), findsOneWidget);
  });

  testWidgets('stretches List/Map toggle and Filters + Near me pill rows full width at equal 40dp height on mobile', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response('{"branches": [], "next_cursor": null}', 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final toggleFinder = find.byType(SegmentedButton<Object?>).evaluate().isNotEmpty
        ? find.byType(SegmentedButton<Object?>)
        : find.byWidgetPredicate((w) => w.runtimeType.toString().startsWith('SegmentedButton<'));
    final filtersBtn = find.ancestor(
      of: find.text('Filters'),
      matching: find.byType(OutlinedButton),
    );
    final nearMeBtn = find.ancestor(
      of: find.text('Near me'),
      matching: find.byType(OutlinedButton),
    );

    final toggleRect = tester.getRect(toggleFinder);
    final filtersRect = tester.getRect(filtersBtn);
    final nearMeRect = tester.getRect(nearMeBtn);

    final filtersWidget = tester.widget<OutlinedButton>(filtersBtn);
    final nearMeWidget = tester.widget<OutlinedButton>(nearMeBtn);
    expect(filtersWidget.style?.shape?.resolve({}), isA<StadiumBorder>());
    expect(nearMeWidget.style?.shape?.resolve({}), isA<StadiumBorder>());

    // Full width inside 16px horizontal padding (390 - 32 = 358px) at slimmer 40dp height
    expect(toggleRect.width, closeTo(358.0, 1.0));
    expect(toggleRect.height, closeTo(40.0, 1.0));

    // Filters & Near me sit on one row directly below toggle, matching 40dp height & filling full width
    expect(filtersRect.top, greaterThan(toggleRect.bottom - 1.0));
    expect(filtersRect.top, closeTo(nearMeRect.top, 0.5));
    expect(filtersRect.height, closeTo(40.0, 1.0));
    expect(nearMeRect.height, closeTo(40.0, 1.0));
    expect(filtersRect.width, closeTo(nearMeRect.width, 1.0));
    expect(nearMeRect.left - filtersRect.right, closeTo(8.0, 0.5));
    expect(nearMeRect.right - filtersRect.left, closeTo(358.0, 1.0));
  });

  testWidgets('renders branch cover banner on List cards and selected Map pin preview card', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response(
          jsonEncode({
            'organizations': [
              {'id': 'org-1', 'name': 'SpinCo'},
            ],
          }),
          200,
        );
      }
      return http.Response(
        jsonEncode({
          'branches': [
            {
              'branch_id': 'b-cover',
              'name': 'Test Branch 3',
              'organization_id': 'org-1',
              'organization_name': 'SpinCo',
              'cover_image_url': 'https://img.test/cover.jpg',
              'city': 'Shah Alam',
              'region': 'Selangor',
              'timezone': 'Asia/Kuala_Lumpur',
              'latitude': 3.0738,
              'longitude': 101.4910,
              'service_status': 'open',
              'hours_status': 'open_regular_hours',
              'availability': {
                'washers_available': 2,
                'washers_total': 2,
                'dryers_available': 1,
                'dryers_total': 1,
                'washer_dryers_available': 0,
                'washer_dryers_total': 0,
                'total_available': 3,
                'total_machines': 3,
              },
            },
          ],
          'next_cursor': null,
        }),
        200,
      );
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // List card shows cover banner above branch title
    final listBannerFinder = find.byType(BranchBannerImage);
    expect(listBannerFinder, findsOneWidget);
    expect(
      tester.getRect(listBannerFinder).bottom,
      lessThanOrEqualTo(tester.getRect(find.text('Test Branch 3')).top),
    );

    // Tap "Locate on map" / focus marker on map -> switches to Map tab with selected pin preview card
    await tester.tap(find.byTooltip('Focus marker on map'));
    await tester.pumpAndSettle();

    final mapBannerFinder = find.byType(BranchBannerImage);
    expect(mapBannerFinder, findsOneWidget);
    expect(find.text('View branch'), findsOneWidget);
    expect(
      tester.getRect(mapBannerFinder).bottom,
      lessThanOrEqualTo(tester.getRect(find.text('Test Branch 3')).top),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('hides Android Settings button inside location notice banner when running on Web', (
    tester,
  ) async {
    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response('{"branches": [], "next_cursor": null}', 200);
    });

    final locationService = _FakeLocationService(
      const LocationLookupResult(
        outcome: LocationOutcome.deniedForever,
        message: 'Location access is blocked in your browser. Allow location permission for this site in your browser settings.',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          locationService: locationService,
          tileProvider: _BlankMemoryTileProvider(),
          isWebOverride: true,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Near me'));
    await tester.pumpAndSettle();

    expect(find.textContaining('browser settings'), findsOneWidget);
    expect(find.widgetWithText(TextButton, 'Settings'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('mobile DiscoveryScreen defers map mount until opened and preserves map state across List-Map toggles', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response(multiOrgResponse, 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // List-first mobile visitors do not mount or request tiles until Map is tapped.
    expect(find.byType(BranchMapPane), findsNothing);

    await tester.tap(find.text('Map'));
    await tester.pumpAndSettle();
    expect(find.byType(BranchMapPane), findsOneWidget);
    final firstMapState = tester.state(find.byType(BranchMapPane));

    // Returning to List preserves the BranchMapPane inside IndexedStack for instant switch-back.
    await tester.tap(find.text('List'));
    await tester.pumpAndSettle();
    expect(find.byType(BranchMapPane, skipOffstage: false), findsOneWidget);

    await tester.tap(find.text('Map'));
    await tester.pumpAndSettle();
    expect(identical(tester.state(find.byType(BranchMapPane)), firstMapState), isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('wide DiscoveryScreen defers tile mount while initial branches load and cleans up cleanly', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final branchesCompleter = Completer<http.Response>();
    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return branchesCompleter.future;
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Loading map...'), findsOneWidget);
    expect(find.byType(FlutterMap), findsNothing);

    branchesCompleter.complete(http.Response(multiOrgResponse, 200));
    await tester.pumpAndSettle();

    expect(find.text('Loading map...'), findsNothing);
    expect(find.byType(FlutterMap), findsOneWidget);
    expect(find.text('© OpenStreetMap contributors'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('map preview card opens on marker tap and closes when tapping elsewhere on map or re-tapping marker', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      return http.Response(multiOrgResponse, 200);
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Map'));
    await tester.pumpAndSettle();

    expect(find.text('View branch'), findsNothing);

    final markerFinder = find.descendant(
      of: find.byType(FlutterMap),
      matching: find.text('AW'),
    );
    expect(markerFinder, findsOneWidget);
    await tester.tap(markerFinder);
    await tester.pumpAndSettle();
    expect(find.text('View branch'), findsOneWidget);

    // Tapping empty map canvas closes the preview card (allow flutter_map's 250ms double-tap timeout).
    final mapRect = tester.getRect(find.byType(FlutterMap));
    await tester.tapAt(Offset(mapRect.left + 20, mapRect.top + 80));
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.text('View branch'), findsNothing);

    // Re-tapping the marker opens it, and tapping the same marker again toggles it closed.
    await tester.tap(markerFinder);
    await tester.pumpAndSettle();
    expect(find.text('View branch'), findsOneWidget);

    await tester.tap(markerFinder);
    await tester.pumpAndSettle();
    expect(find.text('View branch'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('DiscoveryScreen silently refreshes updated free machine counts without resetting directory view', (
    tester,
  ) async {
    var updatedCounts = false;
    var branchFetches = 0;

    final client = MockClient((req) async {
      if (req.url.path == '/public/organizations') {
        return http.Response('{"organizations": []}', 200);
      }
      branchFetches += 1;
      return http.Response(
        jsonEncode({
          'branches': [
            {
              'branch_id': 'b-1',
              'name': 'City Hub',
              'organization_id': 'org-a',
              'organization_name': 'Alpha Wash',
              'city': 'Shah Alam',
              'region': 'Selangor',
              'timezone': 'Asia/Kuala_Lumpur',
              'latitude': 3.0738,
              'longitude': 101.4910,
              'service_status': 'open',
              'hours_status': 'open_regular_hours',
              'availability': {
                'washers_available': updatedCounts ? 2 : 1,
                'washers_total': 2,
                'dryers_available': 0,
                'dryers_total': 0,
                'washer_dryers_available': 0,
                'washer_dryers_total': 0,
                'total_available': updatedCounts ? 2 : 1,
                'total_machines': 2,
              },
            },
          ],
          'next_cursor': null,
        }),
        200,
      );
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: SpinSenseTheme.darkTheme,
        home: DiscoveryScreen(
          apiService: PublicApiService(baseUrl: 'https://x.test', client: client),
          tileProvider: _BlankMemoryTileProvider(),
          pollInterval: const Duration(seconds: 20),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(branchFetches, 1);
    expect(find.text('1/2'), findsOneWidget);

    updatedCounts = true;
    await tester.pump(const Duration(seconds: 21));
    await tester.pumpAndSettle();

    expect(branchFetches, greaterThanOrEqualTo(2));
    expect(find.text('2/2'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  group('buildNearMeCameraPoints', () {
    PublicBranchSummary branchAt(String id, {double? lat, double? lon}) {
      return PublicBranchSummary(
        branchId: id,
        name: id,
        organizationId: 'org-1',
        organizationName: 'SpinCo',
        timezone: 'Asia/Kuala_Lumpur',
        latitude: lat,
        longitude: lon,
        serviceStatus: 'open',
        hoursStatus: HoursStatus.openRegularHours,
        availability: const MachineAvailabilitySummary(
          washersAvailable: 1,
          washersTotal: 1,
          dryersAvailable: 0,
          dryersTotal: 0,
          washerDryersAvailable: 0,
          washerDryersTotal: 0,
          totalAvailable: 1,
          totalMachines: 1,
        ),
      );
    }

    test('frames user and up to 3 closest branches while excluding distant outliers', () {
      const user = CustomerCoordinates(latitude: 3.0565, longitude: 101.5540);
      final points = buildNearMeCameraPoints(
        [
          branchAt('far-penang', lat: 5.4164, lon: 100.3327),
          branchAt('outlier-35km', lat: 3.2500, lon: 101.8000),
          branchAt('near-1', lat: 3.0570, lon: 101.5545),
          branchAt('near-2', lat: 3.0680, lon: 101.5620),
          branchAt('near-3', lat: 3.0738, lon: 101.5710),
          branchAt('near-4-extra', lat: 3.0760, lon: 101.5750),
        ],
        user,
      );

      expect(points.length, 4); // user + max 3 nearby branches
      expect(points.first, const LatLng(3.0565, 101.5540));
      expect(points.contains(const LatLng(3.2500, 101.8000)), isFalse);
      expect(points.contains(const LatLng(5.4164, 100.3327)), isFalse);
      expect(points.contains(const LatLng(3.0760, 101.5750)), isFalse);
    });

    test('falls back to user point when zero branches have coordinates', () {
      const user = CustomerCoordinates(latitude: 3.0565, longitude: 101.5540);
      final points = buildNearMeCameraPoints([branchAt('no-coord')], user);
      expect(points, [const LatLng(3.0565, 101.5540)]);
    });

    test('frames closest cluster when user is over 100 km from all branches', () {
      const remoteUser = CustomerCoordinates(latitude: 1.3521, longitude: 103.8198); // Singapore
      final points = buildNearMeCameraPoints(
        [
          branchAt('penang', lat: 5.4164, lon: 100.3327),
          branchAt('shah-alam-1', lat: 3.0738, lon: 101.5183),
          branchAt('kl-2', lat: 3.1390, lon: 101.6869),
        ],
        remoteUser,
      );

      expect(points.contains(const LatLng(1.3521, 103.8198)), isFalse);
      expect(points.contains(const LatLng(5.4164, 100.3327)), isFalse);
      expect(points, containsAll([
        const LatLng(3.0738, 101.5183),
        const LatLng(3.1390, 101.6869),
      ]));
    });
  });

  testWidgets(
    'Near me on mobile Map pane zooms into user location and nearest branch, with Fit pins and re-center controls',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final grantedLocation = _FakeLocationService(
        const LocationLookupResult(
          outcome: LocationOutcome.granted,
          coordinates: CustomerCoordinates(latitude: 3.0565, longitude: 101.5540),
        ),
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: SpinSenseTheme.darkTheme,
          home: DiscoveryScreen(
            apiService: PublicApiService(
              baseUrl: 'https://x.test',
              client: twoPageClient(),
            ),
            locationService: grantedLocation,
            tileProvider: _BlankMemoryTileProvider(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.text('Map'));
      await tester.pumpAndSettle();

      final mapBefore = tester.widget<FlutterMap>(find.byType(FlutterMap));
      final controller = mapBefore.mapController!;
      final zoomBefore = controller.camera.zoom;

      await tester.tap(find.text('Near me'));
      await tester.pumpAndSettle();

      const customerLatLng = LatLng(3.0565, 101.5540);
      const nearLatLng = LatLng(3.0570, 101.5545);
      const farLatLng = LatLng(3.2500, 101.8000);

      final boundsAfterNearMe = controller.camera.visibleBounds;
      expect(boundsAfterNearMe.contains(customerLatLng), isTrue);
      expect(boundsAfterNearMe.contains(nearLatLng), isTrue);
      expect(boundsAfterNearMe.contains(farLatLng), isFalse);
      expect(controller.camera.zoom, greaterThan(zoomBefore));

      // "Fit pins" zooms back out to include both near and far branches.
      await tester.tap(find.text('Fit pins'));
      await tester.pumpAndSettle();
      final boundsAfterFitAll = controller.camera.visibleBounds;
      expect(boundsAfterFitAll.contains(nearLatLng), isTrue);
      expect(boundsAfterFitAll.contains(farLatLng), isTrue);

      // Re-center button snaps back to customer + closest branch.
      await tester.tap(find.byTooltip('Zoom to nearest branches'));
      await tester.pumpAndSettle();
      final boundsAfterRecenter = controller.camera.visibleBounds;
      expect(boundsAfterRecenter.contains(customerLatLng), isTrue);
      expect(boundsAfterRecenter.contains(nearLatLng), isTrue);
      expect(boundsAfterRecenter.contains(farLatLng), isFalse);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Near me on mobile List pane pre-zooms Map to nearest branch once user opens Map tab',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final grantedLocation = _FakeLocationService(
        const LocationLookupResult(
          outcome: LocationOutcome.granted,
          coordinates: CustomerCoordinates(latitude: 3.0565, longitude: 101.5540),
        ),
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: SpinSenseTheme.darkTheme,
          home: DiscoveryScreen(
            apiService: PublicApiService(
              baseUrl: 'https://x.test',
              client: twoPageClient(),
            ),
            locationService: grantedLocation,
            tileProvider: _BlankMemoryTileProvider(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Map has not mounted yet while user taps Near me on List tab.
      expect(find.byType(BranchMapPane), findsNothing);
      await tester.tap(find.text('Near me'));
      await tester.pumpAndSettle();

      // Switching to Map opens pre-zoomed onto customer + near branch.
      await tester.tap(find.text('Map'));
      await tester.pumpAndSettle();

      final controller =
          tester.widget<FlutterMap>(find.byType(FlutterMap)).mapController!;
      final bounds = controller.camera.visibleBounds;
      expect(bounds.contains(const LatLng(3.0565, 101.5540)), isTrue);
      expect(bounds.contains(const LatLng(3.0570, 101.5545)), isTrue);
      expect(bounds.contains(const LatLng(3.2500, 101.8000)), isFalse);
      expect(tester.takeException(), isNull);
    },
  );
}
