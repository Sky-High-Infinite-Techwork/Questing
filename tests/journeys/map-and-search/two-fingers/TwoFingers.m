// Puts two fingers on the iPhone's screen. Maestro has one finger only. It spreads them, turns them,
// slides them up together and spreads them again, on whatever app is named in APP_ID.
#import <XCTest/XCTest.h>

// Xcode's own names for this, which it doesn't publish. Appium's WebDriverAgent uses the same ones.
@interface XCPointerEventPath : NSObject
- (instancetype)initForTouchAtPoint:(CGPoint)point offset:(double)seconds;
- (void)moveToPoint:(CGPoint)point atOffset:(double)seconds;
- (void)liftUpAtOffset:(double)seconds;
@end
@interface XCSynthesizedEventRecord : NSObject
- (instancetype)initWithName:(NSString *)name interfaceOrientation:(NSInteger)orientation;
- (void)addPointerEventPath:(XCPointerEventPath *)path;
- (BOOL)synthesizeWithError:(NSError **)error;
@end

@interface TwoFingers : XCTestCase
@end

@implementation TwoFingers

/// Moves both fingers for one second. `where` gives finger 0 or 1 its place when `part` of it is done.
- (void)move:(NSString *)name where:(CGPoint (^)(int finger, double part))where {
  XCSynthesizedEventRecord *record = [[NSClassFromString(@"XCSynthesizedEventRecord") alloc] initWithName:name
                                                                                     interfaceOrientation:1];
  for (int finger = 0; finger < 2; finger += 1) {
    XCPointerEventPath *path = [[NSClassFromString(@"XCPointerEventPath") alloc] initForTouchAtPoint:where(finger, 0)
                                                                                              offset:0];
    for (int step = 1; step <= 20; step += 1) [path moveToPoint:where(finger, step / 20.0) atOffset:step / 20.0];
    [path liftUpAtOffset:1.1];
    [record addPointerEventPath:path];
  }
  NSError *error;
  XCTAssertTrue([record synthesizeWithError:&error], @"%@: %@", name, error);
  [NSThread sleepForTimeInterval:1.5];
}

- (void)testMoves {
  XCUIApplication *app = [[XCUIApplication alloc] initWithBundleIdentifier:NSProcessInfo.processInfo.environment[@"APP_ID"]];
  [app activate];
  CGSize size = app.frame.size;
  CGPoint middle = CGPointMake(size.width / 2, size.height / 2);
  CGPoint (^around)(int, double, double) = ^(int finger, double away, double angle) {
    double side = finger == 0 ? -1 : 1;
    return CGPointMake(middle.x + side * away * cos(angle), middle.y + side * away * sin(angle));
  };
  [self move:@"spread" where:^(int finger, double part) { return around(finger, 50 + 60 * part, 0); }];
  [self move:@"turn" where:^(int finger, double part) { return around(finger, 100, part * M_PI / 3); }];
  [self move:@"slide" where:^(int finger, double part) {
    return CGPointMake(middle.x + (finger == 0 ? -60 : 60), middle.y + 100 - 200 * part);
  }];
  // A phone can miss the first thing that touches it, so it spreads them once more.
  [self move:@"spread again" where:^(int finger, double part) { return around(finger, 40 + 120 * part, 0); }];
}

@end
