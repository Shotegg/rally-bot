import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { rallyRepo } from '../storage/rallyRepo.js';
import { calculateAgainstEnemy, formatUtcTime } from '../domain/calc.js';
import { creatorTravelTime } from '../domain/creatorTiming.js';
import { TARGETS } from '../domain/targets.js';
import { resultEmbed } from '../ui/embeds.js';

function buildEnemyMatrixPayload({ enemies, start, mode }) {
  const pageEnemies = enemies.slice(start, start + 5);
  const rows = pageEnemies.map((enemy) => {
    const row = [];
    TARGETS.forEach((_, targetIndex) => {
      row.push({
        customId: `enemyCalc:${mode}:${enemy.id}:${targetIndex}`,
        label: enemy.name
      });
    });
    return row;
  });

  const shownCount = Math.min(start + pageEnemies.length, enemies.length);
  return { rows, shownCount };
}

async function sendModeMatrixFollowUps(interaction, mode) {
  const guildId = interaction.guildId;
  const enemies = await rallyRepo.listCreators({ guildId, side: 'enemy' });
  if (!enemies.length) {
    await interaction.editReply({ content: 'No enemies found.' });
    return;
  }

  await interaction.editReply({
    content: `Mode selected: **${mode === 'enemy' ? 'counter by enemy' : 'counter by target'}**`,
  });

  for (let start = 0; start < enemies.length; start += 5) {
    const { rows, shownCount } = buildEnemyMatrixPayload({ enemies, start, mode });
    const components = rows.map((row) => new ActionRowBuilder().addComponents(
      ...row.map((btn) => (
        new ButtonBuilder()
          .setCustomId(btn.customId)
          .setLabel(btn.label)
          .setStyle(ButtonStyle.Primary)
      ))
    ));

    await interaction.followUp({
      embeds: [resultEmbed({
        title: 'Enemies matrix (row = enemy, column = target)',
        lines: [
          ...(start === 0 ? [
            'When an enemy starts a rally, find the row with their name and press the button for the target.',
            `Buttons are ordered from left to right: **${TARGETS.join(' → ')}**.`
          ] : []),
          `shown: **${shownCount}/${enemies.length}**`
        ]
      })],
      components,
      ephemeral: true
    });
  }
}

export async function handleEnemyModeButton(interaction) {
  const mode = interaction.customId.split(':')[1];
  if (mode !== 'target' && mode !== 'enemy') {
    await interaction.reply({ content: 'Invalid mode.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  await sendModeMatrixFollowUps(interaction, mode);
}

export async function handleAllyTimingsButton(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const guildId = interaction.guildId;
  const parts = interaction.customId.split(':');
  const hasMode = parts.length >= 4 && (parts[1] === 'target' || parts[1] === 'enemy');
  const mode = hasMode ? parts[1] : 'target';
  const enemyId = Number(hasMode ? parts[2] : parts[1]);
  const targetIndex = Number(hasMode ? parts[3] : parts[2]);

  const enemies = await rallyRepo.listCreators({ guildId, side: 'enemy' });
  const enemy = enemies.find(e => e.id === enemyId);
  if (!enemy) {
    await interaction.editReply({ content: 'Enemy not found.' });
    return;
  }

  const target = Number.isInteger(targetIndex) && targetIndex >= 0 && targetIndex < TARGETS.length
    ? TARGETS[targetIndex]
    : '';
  if (!target) {
    await interaction.editReply({ content: 'Invalid target.' });
    return;
  }

  const enemyTravelSec = creatorTravelTime(enemy, target);
  if (!Number.isFinite(enemyTravelSec)) {
    await interaction.editReply({ content: `Enemy ${enemy.name} has no timing for ${target}.` });
    return;
  }

  const allies = await rallyRepo.listCreators({ guildId, side: 'ally' });

  const selectedAllyNames = mode === 'enemy'
    ? new Set((enemy.enemy_allies || []).map(name => String(name).trim()).filter(Boolean))
    : null;

  const enriched = allies.map(a => ({
    name: a.discord_user_id ? `<@${a.discord_user_id}>` : a.name,
    enabled: a.enabled,
    travel_sec: creatorTravelTime(a, target),
    counter_enabled: mode === 'enemy'
      ? selectedAllyNames.has(a.name)
      : Boolean(a.counter_targets?.[target])
  }));

  const now = new Date();
  const results = calculateAgainstEnemy({
    now,
    enemy: { name: enemy.name, target, travel_sec: enemyTravelSec },
    allies: enriched
  });

  if (!results.length) {
    await interaction.editReply({ content: `(no results) for ${enemy.name} @ ${target}` });
    return;
  }

  const toLine = (r) => `${r.target} -> ${formatUtcTime(r.time)} -> ${r.name}`;

  for (const result of results) {
    await interaction.channel.send({ content: toLine(result), allowedMentions: { parse: ['users'] } });
  }
  await interaction.deleteReply();
}
