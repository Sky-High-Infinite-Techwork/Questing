// Temporary, issue 573. Put into the app when it opens. It can hold the main thread at the first letter,
// and writes down where the main thread is whenever it is stuck.
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <mach/mach.h>
#import <dlfcn.h>
static FILE *out; static double hold; static BOOL held; static thread_t mainThread;
static double now(void) { return [NSDate date].timeIntervalSince1970; }
static void say(NSString *s) { NSLog(@"W573 %@", s); if (out) { double t = now(); fprintf(out, "%02d:%06.3f %s\n", ((int)t / 60) % 60, fmod(t, 60), s.UTF8String); fflush(out); } }
static void maybeHold(const char *where) {
  if (held) return; held = YES; say([NSString stringWithFormat:@"first letter in %s", where]);
  if (hold > 0) { say([NSString stringWithFormat:@"holding %.1f", hold]); usleep(hold * 1e6); say(@"let go"); }
}
static void hook(void) {
  // React Native's own answer to "may this letter go in?", which iOS asks between adding and inserting it.
  Class c = objc_getClass("RCTBackedTextFieldDelegateAdapter"); SEL sel = @selector(textField:shouldChangeCharactersInRange:replacementString:);
  Method m = class_getInstanceMethod(c, sel); if (!m) { say(@"no hook"); return; }
  BOOL (*old)(id, SEL, id, NSRange, id) = (void *)method_getImplementation(m);
  method_setImplementation(m, imp_implementationWithBlock(^BOOL(id me, id box, NSRange at, id text) { 
    if (![text rangeOfCharacterFromSet:NSCharacterSet.decimalDigitCharacterSet].length) return old(me, sel, box, at, text);
    maybeHold("shouldChange"); static int digits; digits++;
    if (digits == 10 && getenv("W573_BLUR")) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 200 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ say(@"the app closes the box itself"); [(UITextField *)box resignFirstResponder]; });
    return old(me, sel, box, at, text); }));
  say(@"hooked");
}
static BOOL rd(uintptr_t a, void *to, size_t n) { vm_size_t got = 0; return vm_read_overwrite(mach_task_self(), a, n, (vm_address_t)to, &got) == KERN_SUCCESS && got == n; }
static void stack(double stuck) {
  uintptr_t pcs[90]; int n = 0; arm_thread_state64_t st; mach_msg_type_number_t c = ARM_THREAD_STATE64_COUNT;
  thread_suspend(mainThread);
  if (thread_get_state(mainThread, ARM_THREAD_STATE64, (thread_state_t)&st, &c) == KERN_SUCCESS) {
    pcs[n++] = arm_thread_state64_get_pc(st); pcs[n++] = arm_thread_state64_get_lr(st);
    uintptr_t fp = arm_thread_state64_get_fp(st), two[2];
    while (n < 90 && fp && rd(fp, two, 16)) { pcs[n++] = two[1] & 0x7fffffffffff; if (two[0] <= fp) break; fp = two[0]; }
  }
  thread_resume(mainThread);
  NSMutableString *s = [NSMutableString stringWithFormat:@"STUCK %.2f s, main thread at:", stuck];
  for (int i = 0; i < n; i++) { Dl_info d; if (dladdr((void *)pcs[i], &d)) [s appendFormat:@"\n    %s  %s", strrchr(d.dli_fname, '/') + 1, d.dli_sname ?: "?"]; }
  say(s);
}
__attribute__((constructor)) static void start(void) {
  const char *f = getenv("W573_OUT"); if (f) out = fopen(f, "a"); hold = atof(getenv("W573_HOLD") ?: "0"); mainThread = mach_thread_self();
  say([NSString stringWithFormat:@"in the app, pid %d, hold %.1f", getpid(), hold]);
  dispatch_async(dispatch_get_main_queue(), ^{ hook(); });
  [NSThread detachNewThreadWithBlock:^{
    __block volatile double seen = now(); double asks[] = {0.5, 1.2, 2.5, 4, 5.5};
    for (;;) {
      double asked = now(); __block volatile BOOL back = NO; int k = 0;
      dispatch_async(dispatch_get_main_queue(), ^{ back = YES; seen = now(); });
      while (!back) { usleep(20000); if (k < 5 && !back && now() - asked > asks[k]) { stack(now() - asked); k++; } }
      if (k) say([NSString stringWithFormat:@"free again after %.2f s", seen - asked]);
      usleep(50000);
    }
  }];
}
