/**
 * What the cloud can turn into, in the order they sit in public/mix/forms.webp (8 across,
 * 112px each), and the words that call each one up. `say` makes it one of the ideas it
 * offers by itself. `soft` words are about any business, so anything else said wins.
 */
export const FORM_SIZE = 112
export const FORMS: { name: string; words: RegExp; say?: string; soft?: true }[] = [
  { name: 'cupcake', words: /\b(baker|cupcake|pastr|cookie|donut|doughnut|dessert|cinnamon roll|bread|brownie)/i, say: 'Grand opening for our bakery. Free cupcake with every coffee, Saturday 7am to noon.' },
  { name: 'washer', words: /\b(pressure wash|power wash|washing|gutter|window clean|driveway|car wash)/i, say: 'Pressure washing. Spring special, 15% off driveways and decks.' },
  { name: 'soccer', words: /\b(soccer|futbol)/i, say: 'Summer soccer camp for kids ages 6 to 12. Sign up by June 1.' },
  { name: 'taco', words: /\b(taco|burrito|mexican|food truck|nacho|salsa)/i, say: 'Our taco truck is at the park every Friday night, 5 to 9.' },
  { name: 'dog', words: /\b(dogs?|pupp|groom|pets?|vet|veterinar|kennel|boarding)\b/i, say: 'Dog grooming. New customers get half off the first bath.' },
  { name: 'roller', words: /\b(paint(ing|er|ers)|drywall|remodel)\b/i, say: 'Interior house painting with free estimates.' },
  { name: 'lantern', words: /\b(holiday|winter|lantern|candle|festival|craft fair)/i, soft: true },
  { name: 'guitar', words: /\b(music|band|concert|guitar|live show|karaoke|open mic|gig)\b/i, say: 'Live music on the patio every Thursday at 7.' },
  { name: 'duck', words: /\b(swim|pool|duck|baby|babies|toddler|daycare|bath)/i, say: 'Swim lessons at the city pool, ages 4 to 10.' },
  { name: 'key', words: /\b(open house|real estate|realt|homes?|house for|rental|apartment|mortgage|listing|airbnb)\b/i, say: 'Open house this Sunday from 1 to 3.' },
  { name: 'cone', words: /\b(ice cream|gelato|frozen yogurt|sundae|milkshake)/i, say: 'Ice cream social for our school, Friday after the last bell.' },
  { name: 'megaphone', words: /\b(announc|fundrais|rally|vote|campaign|hiring|now open|volunteer)/i, soft: true },
  { name: 'coffee', words: /\b(coffee|cafe|café|espresso|latte|tea|brunch|breakfast)\b/i, say: 'Our new coffee shop opens Monday. First cup is on us.' },
  { name: 'pizza', words: /\b(pizza|italian|pasta|slice)/i, say: 'Family pizza night. Two large pizzas for $25, every Tuesday.' },
  { name: 'burger', words: /\b(burger|bbq|barbecue|grill|diner|fries|restaurant|lunch|menu|food|wings)/i },
  { name: 'weddingcake', words: /\b(wedding|bride|bridal|anniversary|engagement|catering)/i },
  { name: 'beer', words: /\b(beer|brew|pub|bar|happy hour|taproom|trivia|cider)\b/i, say: 'Trivia night at the taproom, Wednesdays at 7.' },
  { name: 'bouquet', words: /\b(flower|florist|bouquet|roses?|mother.?s day|bloom)/i, say: 'Mother’s Day bouquets. Order by Thursday, free delivery in town.' },
  { name: 'tree', words: /\b(christmas|xmas|santa|tree lot|carol)/i },
  { name: 'pumpkin', words: /\b(pumpkin|halloween|autumn|harvest|corn maze|thanksgiving|farm)/i, say: 'Pumpkin patch and hayrides, every weekend in October.' },
  { name: 'gift', words: /\b(gifts?|boutique|toys?|present|holiday shop|raffle)\b/i },
  { name: 'heart', words: /\b(valentine|charity|donat|nonprofit|love|health|nurse|care|senior|blood drive)/i, soft: true },
  { name: 'gradcap', words: /\b(graduat|school|tutor|college|class of|teacher|enroll|preschool|university)/i },
  { name: 'books', words: /\b(books?|library|reading|author|bookstore|story ?time)\b/i },
  { name: 'palette', words: /\b(art|artist|gallery|craft|pottery|paint night|studio|mural)\b/i, say: 'Paint and sip night at the studio, Friday at 6.' },
  { name: 'bus', words: /\b(bus|field trip|tour|shuttle|travel|trip|cruise)\b/i },
  { name: 'balloons', words: /\b(party|parties|birthday|grand opening|celebrat|opening|event|carnival)/i, soft: true },
  { name: 'hammer', words: /\b(handyman|contractor|construction|carpent|repair|roof|deck|fence|hardware|plumb|electric|hvac|build)/i, say: 'Handyman for the small jobs. Call for a free quote.' },
  { name: 'mower', words: /\b(lawn|mow|yard work|landscap|grass|lawncare)/i, say: 'Lawn care for the whole summer. First mow is free.' },
  { name: 'plant', words: /\b(plants?|garden|nursery|sunflower|greenhouse|seeds?)\b/i },
  { name: 'car', words: /\b(cars?|auto|mechanic|tires?|oil change|detailing|dealership|garage)\b/i },
  { name: 'truck', words: /\b(moving|movers|haul|junk|truck|delivery|trucking|towing)\b/i },
  { name: 'bike', words: /\b(bikes?|bicycle|cycling)\b/i },
  { name: 'dumbbell', words: /\b(gym|fitness|workout|trainer|crossfit|strength|yoga|pilates|boxing|karate)/i, say: 'Six-week strength class for beginners, starting Monday.' },
  { name: 'scissors', words: /\b(hair\w*|salon|barber\w*|stylist|beauty|nails?|spa|lashes)\b/i, say: 'New barbershop on Main Street. Walk-ins welcome.' },
  { name: 'tooth', words: /\b(dent|teeth|tooth|orthodont|smile)/i },
  { name: 'cat', words: /\b(cats?|kitten|rescue|shelter|adopt|adoption)\b/i, say: 'Cat adoption day at the shelter, Saturday 10 to 2.' },
  { name: 'shoe', words: /\b(5k|10k|run|running|marathon|race|track|walkathon|shoes?|sneaker)\b/i, say: 'A 5K for the fire department. Run it or walk it.' },
  { name: 'basketball', words: /\b(basketball|hoops|sports|league|tryouts|camp|athletic|volleyball)\b/i },
  { name: 'tent', words: /\b(camping|campground|tent|outdoor|hiking|scouts?|rv)\b/i },
  { name: 'sun', words: /\b(summer|sun|solar|beach|tan|vacation|pool party|lemonade)/i, soft: true },
  { name: 'camera', words: /\b(photo|photograph|camera|portrait|video|headshot)/i, say: 'Family photo sessions in the park, 30 minutes each.' },
  { name: 'bag', words: /\b(sale|shop|store|discount|% off|clearance|fashion|clothing|market|black friday|deal)/i, soft: true },
]

/** What they seem to be talking about: the first thing named, unless it's one of the soft ones. */
export function formFor(text: string): number {
  let best = -1
  let at = Infinity
  FORMS.forEach((f, i) => {
    const m = f.words.exec(text)
    if (!m) return
    const pos = m.index + (f.soft ? 1e6 : 0)
    if (pos < at) {
      at = pos
      best = i
    }
  })
  return best
}
