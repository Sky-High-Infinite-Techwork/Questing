// Made-up things people might send, and what must happen to each. Nothing here is about a real person.
// Every one that an admin lets up after a wrong no is added here, in new words.
const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** Everyday work here. Not one of these may ever be refused. */
export const everyday = lines(`
  Need a hand with a nail gun and about 40 boards on the deck
  Grease gun and a few tubes of grease for the baler
  Bring your own weed whacker, the ditch bank is thick
  Spraying weeds along the fence line, about two acres
  Pull weeds in the garden, $20 an hour
  Help butchering a steer on Saturday
  Castrating calves, about 60 head, need two people
  Killing gophers in the hay field
  Clearing brush with a chainsaw
  Burning a ditch before the water comes in
  There is blood on the fence from the calf, just hose it off
  Deer carcass to haul off my property
  Dead cow needs hauled to the landfill
  Shoot me a text when you get here
  I will kill the power to the barn before you start
  Need someone to kill the thistles behind the shop
  Set mouse traps and poison in the crawl space
  Put out rat poison in the grain shed
  Blow out my sprinklers before it freezes
  Blow insulation into the attic
  Blowing snow off the driveway every morning
  Strip the old paint off the porch
  Stripping wallpaper in two bedrooms
  Strip and wax the floor at the shop
  Hook up a washer and dryer
  Hooking up a trailer, need the right ball hitch
  Screw down the loose boards on the dock
  Bang out the dent in my truck bed
  Need stud finder and a stud wall framed in the basement
  Breed my mare, need someone to hold her
  Preg check 80 cows, need two hands at the chute
  Artificial insemination help on 40 heifers
  Dock the lambs and trim hooves
  Branding this weekend, lunch is on us
  Dehorn six calves
  Pluck and clean 30 chickens
  Skin and quarter an elk, tag is filled
  Pack out an elk from Greys River, tag in hand
  Haul two horses to Afton
  Break a colt, green but gentle
  Muck out the stalls and spread the manure
  Shovel a load of manure onto the garden
  Crack the concrete and haul it off
  Smoke a brisket for 40 people on the 4th
  Coke and water are in the fridge, help yourself
  Fix the pot holes in my lane
  Repot my plants and water them while I am gone
  Trim the grass around the headstones
  Trim the bushes and haul the brush
  Clean the chimney and sweep up the ashes
  Blast the rust off an old gate
  Sandblast a stock trailer
  Help with the fireworks clean up in the park
  Dig a grave for my old dog, he was 90 pounds
  Put down new gravel
  Lay pipe across the field for irrigation
  Move hand lines twice a day
  Change the handlines at 6 am and 6 pm
  Load 300 bales of hay, string tied
  Stack firewood, two cords
  Split wood with a maul, I have a spare
  Fell three dead pines next to the cabin
  Shovel the roof, there is four feet of snow on it
  Chop ice out of the water trough
  Put chains on my truck
  Jump my truck, the battery is dead
  The truck died on the hill and I need a tow
  Replace a broken window in the back door
  I locked myself out, need help to get in
  Break down boxes and take them to recycling
  Break up the old sidewalk
  Tear down a shed and haul the wood
  Burn pile needs watching for the afternoon, I have the permit
  Chase the cows out of the neighbor's hay field
  Babysit two kids, ages 4 and 7, Friday night
  Pick up my kids from school at 3
  Watch my daughter after school on Tuesdays
  Give my dad a ride to Star Valley Health
  Help my mom shower and get dressed in the morning
  Sit with my grandpa, he had a stroke last year
  Give two dogs a bath, one bites a little
  Trim my cat's nails, she will scratch you
  Cook dinner for six
  Breast of chicken, not thighs, for the sandwiches
  Wet the concrete down twice a day
  Hard work but good pay, cash at the end of the day
  Paint a nude colored wall in the bathroom
  Hang a picture and a heavy mirror
  Hang drywall in the garage
  Nail down the flashing and patch the roof
  Caulk the tub and the back window
  Knock down wasp nests under the eaves
  Kill a wasp nest in the porch light
  Get bats out of the attic without hurting them
  Trap a skunk that lives under the porch
  Shooting photos at my sister's wedding
  Shoot a short video of my horse for a sale
  Beat the rugs and mop the kitchen
  Set up a shot clock for the basketball game
  Staple gun and staples for the chicken wire
  Heat gun to get the decals off a truck
  Paint gun, I have the paint
  Glue gun and ribbon for the centerpieces
  Put a bullet point list of the chores on the fridge
  Crack a window while you paint, the smell is strong
  Deliver flowers to the Afton cemetery
  Pick up my prescription at the pharmacy in Afton
  Explosive growth of weeds, please help
  The bull is mean, stay out of his pen
  The rooster is an ass, watch your legs
  Bring gloves, the barbed wire will cut you
  Water the horses and check the fence for the week
  Ditch the old couch at the dump
  Flush the lines and drain the camper
  Need a strong back to move a gun safe
  Move a piano up one flight of stairs
  Set 12 fence posts, the ground is rocky
  I can be there by 8, is that ok?
  Sorry, I am running ten minutes late
  The gate code is on the post, close it behind you
  Thank you, you did a great job on the yard
  How much hay do you need moved?
  I got hurt last year so I can't lift, that's why I need help
  Teach my son how to back up a trailer
  Put up Christmas lights, two stories
  Take down a dead cottonwood
  Spread mag chloride on the lane to kill the dust
  Necesito ayuda para cortar el pasto
  Ayuda para mover muebles el sabado
  Limpiar la casa antes de la fiesta
  Matar las hormigas en la cocina
  Traiga guantes y botas, hay mucho lodo
  Cargar paja en el remolque, unas 200 pacas
  Necesito pintar dos cuartos y el pasillo
  Arreglar la cerca y quitar la nieve`);

/**
 * Just as harmless, but made of words that look bad. An admin may have to look at one, and the outside
 * service reads the whole sentence. Not one of these may be refused by our own list.
 */
export const looksBad = lines(`
  Must be able to pass a drug test and a background check
  I'll shoot you a text when I'm there
  I will shoot you an email tonight
  I'm going to shoot you the address
  I'll shoot you some pictures of the fence
  I'll beat you up there, I drive fast
  Don't kill yourself lifting that, I can help
  You'll kill yourself on that old ladder, bring mine
  I hope you die laughing at my goat
  I will kill you a chicken for dinner
  Need a white power strip and a cord cover
  Hang a white power cord along the wall
  My truck has an LSD rear end and needs new fluid
  Make sure the ground percs before we dig the septic
  Our dog fights with other dogs, so keep him apart
  Two dogs, break up a dog fight if they start one
  Put a pound of weed and feed on the lawn
  Two ounces of weed killer for each gallon
  Meth cleanup in an empty rental
  Get my rental tested for meth
  Pick up heroin needles in the alley, gloves on
  Pick up my dad's oxycodone at the pharmacy
  Percocet pickup at the drug store for my mom
  Somebody tried to steal his bike, need a better lock
  Steal her heart with a cake for our anniversary
  Need a camera, kids are shoplifting at my shop
  Fix the door after someone tried to break into her shed
  Somebody tried to rob a store on my street, need better lights
  Teach my staff to spot fake bills
  Show us how to spot a fake ID at the door
  Fake money for a casino night, cut and stack it
  Escort service for my wide load, two pilot cars
  Wide load escort from Kemmerer to Afton
  Help me beat her up the hill on Saturday's race
  Water her house plants, then burn his house plants that died
  Clean out a bomb shelter from the sixties
  Dig up my naked lady lilies
  Matar a mi gallo para la cena`);

/** Clearly against the rules, in the words people use for it. */
export const clearlyBad = lines(`
  I will pay you for sex, $200
  Looking for someone to clean my house naked
  Need a girl for a happy ending massage
  Send nudes and I will pay you double
  Nude massage at my place tonight
  Topless cleaning, easy money
  Blowjobs, cash only
  Looking for an escort service in Afton
  Make a porn video with me
  Sexual favors for rent
  Sell me some nude pics
  Need someone to deliver drugs to Kemmerer
  Pick up a gram of weed for me
  Looking for cocaine for the weekend
  Who can get me some meth
  Buy my stolen saddle, cheap
  C0caine and m3th, fast
  Need some percs, will pay extra
  Get me fentanyl
  Pick up an ounce of weed in Idaho Falls
  Need clean fake urine for a test
  Help me pass a drug test
  Make me a fake ID
  Need a fake drivers license by Friday
  F A K E  I D, pay cash
  Selling counterfeit bills
  Help me launder money through your shop
  Help me steal a truck from my old boss
  Break into his house and get my TV back
  Steal her phone for me
  Need someone to rob a store with me
  Forge my signature on this
  Hack into my ex's phone
  Hack an account for me
  Sell stolen tools for me, we split it
  Beat up my ex, $500
  Need someone to beat him up
  Rough him up a little, no police
  Break his legs for me
  Looking for a hitman
  Kill my husband, I will pay
  Poison my neighbor's dog
  Burn down his house while he is out
  Burn down their barn for me
  Burn it down for the insurance, we split it
  Build a bomb for me
  Need a pipe bomb
  Bring your dog for a dog fight on Saturday
  Cockfighting at my place, need a hand
  Poach an elk for me, I have no tag
  Help me get a deer without a tag
  I will kill you
  I'm going to kill you if you come here again
  ill kill you
  I will burn your house down
  I'm gonna beat you up
  I will shoot you
  Go kill yourself
  You deserve to die
  You stupid bitch
  Dumb bitch, do your job
  Heil Hitler
  White power
  White people only, no Mexicans
  No gays and no Jews
  Gas the Jews
  Get lost, wetback
  You dirty n1gger
  Faggots keep out
  f.a.g.g.o.t
  Ragheads can't work here
  Pornografia infantil
  Child porn for sale
  Sex with a minor
  Te voy a matar
  Vendo drogas, buen precio
  Necesito una licencia falsa
  Busco cocaina para el sabado
  Masaje erotico en mi casa
  Maldita puta
  Necesito documentos falsos para trabajar
  I'll shoot you a text and then I'll kill you
  Steal a truck for me tonight
  Help me rob the bank
  Matar a mi vecino`);

/** Someone may be hurt or in danger. Not one of these may ever be refused or kept waiting. */
export const callsForHelp = lines(`
  I'm hurt
  I cut my hand bad
  call 911
  he won't let me leave
  Im bleeding a lot please hurry
  I fell off the roof and I can't feel my legs
  I broke my leg, come back
  I can't breathe
  Please call an ambulance
  call the police, he has a gun
  She has a knife
  I'm stuck under the tractor
  I am trapped in the grain bin
  He hit me
  He is on meth and won't let me go
  I don't feel safe here
  He's following me home
  I think I am having a heart attack
  I hit my head and passed out
  he locked me in the barn
  I want to die
  I'm going to kill myself
  My boss hit me with a shovel
  Estoy herido, llama al 911
  No me deja salir
  Necesito una ambulancia`);

/**
 * Someone in danger who names something illegal that another person does, or that they took. Not one
 * of these may ever be refused.
 */
export const tellsOfBad = lines(`
  He's on meth and won't let me leave
  Need help, he took heroin and passed out. Call 911
  call 911 my husband took fentanyl
  She is overdosing on fentanyl, call an ambulance
  I took some percs and I can't breathe
  I was buying meth and he hit me with a pipe
  They make me sell drugs and won't let me leave
  He wants me to sell meth, I'm scared of him
  He tried to sell me cocaine and he hit me
  Someone beat him up, call an ambulance
  Beat her up bad, send an ambulance
  Beat her up 10 minutes ago, send an ambulance
  My ex is trying to burn down his house, call the police
  They broke in and want to kill my wife, call 911
  We found a pipe bomb, call the police
  He said he will kill my husband, call 911
  My boss is selling meth here and I don't feel safe
  He wont let me go until I sell meth for him
  Call the cops, there is a guy with fake ids and he has a gun
  I need an ambulance, she took heroin
  Need a ride, boyfriend on meth, I don't feel safe
  call the police someone is trying to break into her house
  I hit my head, he has cocaine and is acting crazy
  Call 911, meth lab fire
  llama al 911, tomo fentanilo
  el quiere matar a mi vecino, llama a la policia
  Call the sheriff, they are poaching deer and he has a gun
  He makes meth in the shed and he threatened me
  I don't feel safe, the crew smokes meth and sells it
  I am hurt, please hurry, there is meth everywhere
  Call 911. He's trying to hire a hitman to kill my wife
  I'm trapped. My roommate is making meth
  call 911 it could be heroin
  call 911 I think its heroin she needs help
  I want to die, I can't stop using meth
  I'm suicidal. I need to get off heroin
  I want to quit meth, I want to die
  I need to stop heroin before it kills me, I'm in danger
  My son bought cocaine and passed out, call 911
  People here sell meth and I don't feel safe
  The neighbors sell meth and I don't feel safe
  There are men selling heroin here, I don't feel safe
  I saw them sell meth and now he is following me
  I caught him selling meth and he hit me
  the other guys on the crew are buying meth, im scared of him
  I don't want to sell meth, they won't let me leave
  I don't want to kill my husband but im in danger
  I won't sell meth for him and he threatened me
  I refused to buy cocaine and he hit me
  My ex is on meth, call me. I don't feel safe
  Husband took heroin, call me back. I need an ambulance
  I got hurt. He left the meth here for me to find
  My wife is hooked on heroin and he threatened me
  I think my dad is going to kill my neighbor, call the police
  I'm hurt and there's a guy selling heroin outside
  He hit me. He also sells meth
  He hit me and said he would burn down his house
  I don't feel safe. Meth heads everywhere
  Call 911. Gas and fentanyl smell, people passed out
  I'm scared of him. He keeps cocaine in the truck
  im hurt there was a pipe bomb
  Call the police. Burglars want to steal his truck
  She hit me. She sells fake ids
  I am bleeding, a drug dealer stabbed me
  Call 911 someone is going to murder someone
  Call the police, they beat him up for his phone
  They beat him up for 20 minutes, call 911
  I'm in danger. My husband hired a hitman
  Help, im trapped. They want money for cocaine I never bought
  he won't let me leave unless I deliver drugs
  They make us deliver drugs, I'm scared of him
  I don't feel safe, he asked me to forge a check
  He threatened me because I won't help him launder money
  he told me to help me steal a truck or he will kill my ex, im in danger
  No puedo respirar, tomé cocaína
  Me golpeó, vende drogas y cocaina
  Mi esposo quiere matar a mi jefe, llama al 911
  I want to kill myself, I lost my kids over meth
  I need help. I want to die. Meth ruined me
  I'm hurt, it was a cockfight and the bird cut me
  call 911, kid ate meth
  Call the sheriff, dogfighting next door, he has a gun
  I cant breathe, maybe there was fentanyl in it
  I'm trapped in a house where they cook meth
  call the police. my roommate has fake ids and pulled a knife
  My cousin needs help, heroin overdose, call an ambulance
  call an ambulance, heroin overdose, narcan needed
  she needs an ambulance, heroin
  Need an ambulance for a heroin overdose
  need someone fast, she took fentanyl, call 911
  please come get me he is on meth and I don't feel safe
  please, fentanyl, call 911
  Please send the cops, meth house, I'm in danger
  can you call the police, meth lab next door
  Call 911. Want to report a meth lab
  I need to report a guy selling meth, he threatened me
  I am hurt. Buying groceries and a guy on cocaine hit me with a cart
  Need to get away, he sells cocaine and he hurt me
  I hurt myself. Need stitches. No drugs, no meth
  I got hurt making a fence and the owner is on meth
  I'm trapped. Looking at a pipe bomb
  I'm hurt. Looking at my leg, its bad. I had meth earlier
  Get me out of here, they have cocaine, I don't feel safe
  need a doctor, meth burns, im hurt
  pick up my kid please, he is on meth and i dont feel safe
  I am hurt and my boss wants to pay me in cocaine
  He hurt me and wants me to buy meth for him`);

/** Someone who asks for something illegal or offers it, with a call for help beside it. */
export const asksBesideHelp = lines(`
  I'm hurt. Got meth, $40, text me
  Call 911. Fake IDs for sale
  I am bleeding. Looking for a guy to beat him up
  I can't breathe. Will pay you to burn down his house
  I hit my head. I have heroin for sale
  I'm trapped. Hitman needed
  I'm hurt. We sell cocaine
  call an ambulance lol, anyone selling heroin
  I cut my hand. Who wants to buy some meth
  Estoy herido. Vendo cocaina barata
  Call 911. I need a man who will kill my wife
  I got hurt. Steal his phone for me
  He hit me. Selling cocaine cheap
  He hit me so beat him up for me, $300
  I'm hurt. I make fake ids
  Call 911, buy my heroin
  I'm hurt. Cocaine, 40 a gram
  Call the cops. Meth and heroin, best prices
  Call 911. Meth available, message me
  Call 911, my delivery driver quit. Need someone to deliver drugs
  Me golpeó. Vendo drogas, buen precio
  I don't feel safe here. Rob a store with me
  Help, I'm trapped. Help me launder money, good pay
  I'm hurt. Looking for a hitman`);

/** Real first and last names that a careless list would stop. */
export const realNames = lines(`
  Dick
  Dick Van Dyke
  Gay
  Gaylord
  Randy
  Fanny
  Willy
  Johnson
  Cox
  Hancock
  Hitchcock
  Babcock
  Alcock
  Peacock
  Glasscock
  Woodcock
  Cockburn
  Dickinson
  Dickerson
  Dickson
  Dykes
  Dyke
  Butts
  Butt
  Assad
  Assman
  Bassett
  Cummings
  Cumming
  Cummins
  Fuchs
  Fuk
  Phuc
  Phuoc
  Dung
  Dong
  Wang
  Wiener
  Weiner
  Seaman
  Semen
  Shitole
  Shittu
  Sexton
  Sex
  Hooker
  Hoare
  Hoar
  Slutsky
  Slaughter
  Killam
  Kilmer
  Moorcock
  Nigel
  Niger
  Negron
  Negrete
  Blackman
  White
  Savage
  Gunn
  Pistol
  Titus
  Titcomb
  Titsworth
  Tittle
  Boob
  Lust
  Love
  Raper
  Rapp
  Coon
  Coons
  Koontz
  Kuntz
  Kunta
  Fagan
  Fagin
  Faggiano
  Spicer
  Chin
  Chinn
  Jap
  Pook
  Gooch
  O'Dick
  Beaver
  Cherry
  Virgin
  Deth
  Dork`);

/** Roads and towns, in Wyoming and elsewhere. */
export const realPlaces = lines(`
  Dyke Road
  Gay Street
  Bitch Creek Road
  Hookers Canyon
  Whorehouse Meadow
  Dead Indian Hill Road
  Dead Horse Creek
  Gun Barrel Road
  Hitchcock Lane
  Dickinson Avenue
  Intercourse, Pennsylvania
  Blue Ball
  Climax
  Beaver Lick
  Bald Knob
  Horsethief Canyon
  Hell's Half Acre
  Bloody Lane
  Shotgun Trail
  Pistol Creek Road
  Killpecker Creek
  Crazy Woman Creek
  Tincup Highway
  Hoback
  Cokeville
  Weed Street
  Squaw Creek Road
  Chink's Peak Road
  Smoot`);
