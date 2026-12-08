-- Dart Scorator - Your darts night, on the big screen.
-- Copyright (C) 2026 Mike Schneider
--
-- This program is free software: you can redistribute it and/or modify
-- it under the terms of the GNU General Public License as published by
-- the Free Software Foundation, either version 3 of the License, or
-- (at your option) any later version.
--
-- This program is distributed in the hope that it will be useful,
-- but WITHOUT ANY WARRANTY; without even the implied warranty of
-- MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
-- GNU General Public License for more details.
--
-- You should have received a copy of the GNU General Public License
-- along with this program.  If not, see <https://www.gnu.org/licenses/>.

-- phpMyAdmin SQL Dump
-- version 5.2.1
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1
-- Generation Time: Feb 23, 2025 at 10:32 AM
-- Server version: 10.4.32-MariaDB
-- PHP Version: 8.2.12

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";

--
-- Database: `darts`
--

-- --------------------------------------------------------

--
-- Table structure for table `game_settings`
--

CREATE TABLE `game_settings` (
  `id` int(11) NOT NULL,
  `game_type` varchar(10) NOT NULL,
  `checkin_rule` varchar(20) NOT NULL,
  `checkout_rule` varchar(20) NOT NULL,
  `sets` int(11) NOT NULL,
  `legs` int(11) NOT NULL,
  `game_format` varchar(20) NOT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT NULL ON UPDATE current_timestamp(),
  `speech_language` varchar(20) NOT NULL,
  `speech_type` varchar(10) NOT NULL,
  `email_summary` tinyint(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `game_settings`
--

INSERT INTO `game_settings` (`id`, `game_type`, `checkin_rule`, `checkout_rule`, `sets`, `legs`, `game_format`, `created_at`, `updated_at`, `speech_language`, `speech_type`) VALUES
(1, '301', 'Straight', 'Straight', 2, 2, 'First to', '2025-02-20 09:11:27', NULL, 'Deutsch', 'off');

-- --------------------------------------------------------

--
-- Table structure for table `players`
--MODIFY `id` int(11) NOT NULL AUTO_INCREMENT

CREATE TABLE `players` (
  `id` int(11) NOT NULL,
  `name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `allTimeTotalGamePoints` int(11) DEFAULT 0,
  `allTimeHighestTotal` int(11) DEFAULT 0,
  `allTimeCheckoutOpportunities` int(11) DEFAULT 0,
  `allTimeCheckoutQuote` decimal(5,2) DEFAULT 0.00,
  `allTimeSuccessfulCheckouts` int(11) DEFAULT 0,
  `allTimeAverage` decimal(5,2) DEFAULT 0.00,
  `allTimeThrows` int(11) DEFAULT 0,
  `allTimeLegsPlayed` int(11) DEFAULT 0,
  `allTimeSetsPlayed` int(11) DEFAULT 0,
  `allTimeGamesPlayed` int(11) DEFAULT 0,
  `allTimeLegsLost` int(11) DEFAULT 0,
  `allTimeSetsLost` int(11) DEFAULT 0,
  `allTimeGamesLost` int(11) DEFAULT 0,
  `allTimeLegsWon` int(11) DEFAULT 0,
  `allTimeSetsWon` int(11) DEFAULT 0,
  `allTimeGamesWon` int(11) DEFAULT 0,
  `allTime180s` int(11) DEFAULT 0,
  `allTime140s` int(11) DEFAULT 0,
  `allTime100plus` int(11) DEFAULT 0,
  `allTime60plus` int(11) DEFAULT 0,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT NULL ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE `players`
  ADD PRIMARY KEY (`id`);

  ALTER TABLE `players`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=9;
COMMIT;
-- --------------------------------------------------------

--
-- Table structure for table `selected_players`
--

CREATE TABLE `selected_players` (
  `id` int(11) NOT NULL,
  `game_id` int(11) NOT NULL,
  `player_id` int(11) NOT NULL,
  `position` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Indexes for dumped tables
--

--
-- Indexes for table `game_settings`
--
ALTER TABLE `game_settings`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `players`
--
ALTER TABLE `players`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `selected_players`
--
ALTER TABLE `selected_players`
  ADD PRIMARY KEY (`id`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `game_settings`
--
ALTER TABLE `game_settings`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=2;

--
-- AUTO_INCREMENT for table `players`
--
ALTER TABLE `players`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `selected_players`
--
ALTER TABLE `selected_players`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;
COMMIT;
