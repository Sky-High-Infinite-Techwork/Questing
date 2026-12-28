Pod::Spec.new do |s|
  s.name = 'KeepTyping'
  s.version = '1.0.0'
  s.summary = 'Keeps React Native from writing in a box while a person types in it.'
  s.author = 'Questing'
  s.homepage = 'https://github.com/Sky-High-Infinite-Techwork/Questing'
  s.license = 'MIT'
  s.platforms = { :ios => '16.4' }
  s.source = { git: '' }
  s.static_framework = true
  s.source_files = '*.m'
end
