// Keeps typed letters from going missing on an iPhone. The app never calls this. It works by being in the build.
//
// After a letter, React Native 0.88 compares the box's text with its own copy, and writes its copy in
// when they differ. The phone adds two hidden marks to the text in the box: a paragraph style and React
// Native's own EventEmitter. The copy lacks them, so the same words count as different and are written
// again. When the phone is busy, letters wait in line, and that write lets them in while React Native
// isn't listening. The app never hears of them, or the cursor ends up in the wrong place (PR 344).
//
// So while a person types, this gives the copy the marks it lacks before React Native compares. Any
// other difference, like new words, a new color or a new size, is still written.
//
// tests/phone-build/keep-typing.test.ts fails when a new React Native changes what this counts on.
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

static NSAttributedString *withMarksOf(NSAttributedString *box, NSAttributedString *copy)
{
  NSMutableAttributedString *marked = [copy mutableCopy];
  for (NSAttributedStringKey mark in @[ NSParagraphStyleAttributeName, @"EventEmitter" ]) {
    [copy enumerateAttribute:mark
                     inRange:NSMakeRange(0, copy.length)
                     options:0
                  usingBlock:^(id own, NSRange part, BOOL *stop) {
                    if (own) return;
                    [box enumerateAttribute:mark
                                    inRange:part
                                    options:0
                                 usingBlock:^(id value, NSRange range, BOOL *stopBox) {
                                   if (value) [marked addAttribute:mark value:value range:range];
                                 }];
                  }];
  }
  return marked;
}

@interface KeepTyping : NSObject
@end

@implementation KeepTyping

+ (void)load
{
  SEL name = NSSelectorFromString(@"_textOf:equals:");
  Method method = class_getInstanceMethod(NSClassFromString(@"RCTTextInputComponentView"), name);
  if (!method) return;
  BOOL (*isSame)(id, SEL, NSAttributedString *, NSAttributedString *) = (void *)method_getImplementation(method);
  Ivar input = class_getInstanceVariable(NSClassFromString(@"RCTTextInputComponentView"), "_backedTextInputView");
  if (!input) return;

  method_setImplementation(
      method, imp_implementationWithBlock(^BOOL(id view, NSAttributedString *copy, NSAttributedString *box) {
        if (isSame(view, name, copy, box)) return YES;
        UIView *field = object_getIvar(view, input);
        if (!field.isFirstResponder || ![copy.string isEqualToString:box.string]) return NO;
        return isSame(view, name, withMarksOf(box, copy), box);
      }));
}

@end
