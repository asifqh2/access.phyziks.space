// scripts/update-prices.ts
// One-shot script to update the four AED plan prices.
// Run with: npx tsx scripts/update-prices.ts

import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const updates: { slug: string; pricePaise: number; label: string }[] = [
  { slug: 'chapter-aed',            pricePaise: 10000,  label: 'AED 100'  },
  { slug: 'chapter-combo-aed',      pricePaise: 40000,  label: 'AED 400'  },
  { slug: 'subject-aed',            pricePaise: 89900,  label: 'AED 899'  },
  { slug: 'combo-two-subjects-aed', pricePaise: 170000, label: 'AED 1700' },
  { slug: 'complete-lms-aed',       pricePaise: 399900, label: 'AED 3999' },
];

const descriptions: Record<string, string> = {
  'chapter-aed': 'Get access to any one chapter of your choice. 12-month access.',
  'chapter-combo-aed': 'Get access to any 5 chapters from one subject. Save 20% vs buying individually. 12-month access.',
  'subject-aed': 'Get access to all chapters in any one subject. 12-month access.',
  'combo-two-subjects-aed': 'Get access to any two subjects of your choice. 12-month access.',
  'complete-lms-aed': 'Get access to all subjects and chapters in one full class (Class 11, Class 12, or any class). 12-month access.',
};

async function main() {
  console.log('💰 Updating AED plan prices…\n');

  for (const { slug, pricePaise, label } of updates) {
    const plan = await prisma.plan.findUnique({ where: { slug } });
    if (!plan) {
      console.warn(`  ⚠️  Plan not found: ${slug}`);
      continue;
    }
    const oldPrice = `AED ${plan.pricePaise / 100}`;
    await prisma.plan.update({
      where: { slug },
      data: {
        pricePaise,
        durationDays: 365,
        isPermanent: false,
        description: descriptions[slug],
      },
    });
    console.log(`  ✅  ${slug}: ${oldPrice} → ${label}`);
  }

  console.log('\n✔  Done.');
}
main()
  .catch((e) => { console.error('❌ Failed:', e); process.exit(1); })
  .finally(() => prisma.$disconnect());
