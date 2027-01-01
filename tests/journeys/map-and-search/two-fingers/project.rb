# Makes the Xcode project for TwoFingers.m in the folder it is given.
require 'xcodeproj'
folder = ARGV.fetch(0)
project = Xcodeproj::Project.new(File.join(folder, 'TwoFingers.xcodeproj'))
target = project.new_target(:ui_test_bundle, 'TwoFingers', :ios, '17.0')
target.add_file_references([project.new_file(File.expand_path('TwoFingers.m', __dir__))])
target.build_configurations.each do |config|
  config.build_settings.merge!(
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.skyhighinfinitetechwork.twofingers',
    'PRODUCT_NAME' => 'TwoFingers', 'GENERATE_INFOPLIST_FILE' => 'YES',
    'CODE_SIGN_IDENTITY' => '-', 'CLANG_ENABLE_OBJC_ARC' => 'YES', 'TARGETED_DEVICE_FAMILY' => '1'
  )
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_test_target(target)
scheme.save_as(project.path, 'TwoFingers')
