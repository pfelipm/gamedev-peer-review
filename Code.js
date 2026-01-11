/**
 * @OnlyCurrentDoc
 */

// ==========================================
// DEBUG CONFIGURATION
// Set DEBUG_MODE to true to impersonate a student.
// Make sure DEBUG_EMAIL matches an email in your 'Estudiantes' sheet.
const DEBUG_MODE = false;
const DEBUG_EMAIL = "student@test.com";
// ==========================================

/**
 * Main entry point for the Web App.
 */
function doGet(e) {
    return HtmlService.createTemplateFromFile('index')
        .evaluate()
        .setTitle('Peer Review Tool')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Include helper for HTML templates.
 */
function include(filename) {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Get the current user's email.
 * Handles Debug Mode.
 */
function getUserEmail() {
    if (DEBUG_MODE) {
        return DEBUG_EMAIL;
    }
    return Session.getActiveUser().getEmail();
}

/**
 * API: Get initial state for the user (Role, Config, etc.)
 */
function getInitialState() {
    const email = getUserEmail();
    const teachers = Model.getTeachers();
    const isTeacher = teachers.includes(email);
    const config = Model.getConfig();

    let userData = null;
    if (!isTeacher) {
        userData = Model.getStudentByEmail(email);
    }

    return {
        userEmail: email,
        isTeacher: isTeacher,
        config: config,
        studentData: userData
    };
}

/**
 * API: Get all data for Teacher Dashboard.
 */
function getTeacherDashboardData() {
    try {
        const email = getUserEmail();
        if (!Model.isTeacher(email)) throw new Error("Unauthorized: " + email);

        return {
            students: Model.getStudents(),
            groups: Model.getGroups(),
            questions: Model.getQuestions(),
            responses: Model.getAllResponses(),
            teachers: Model.getTeachersData(),
            config: Model.getConfig()
        };
    } catch (e) {
        Logger.log("Error in getTeacherDashboardData: " + e.toString());
        throw e;
    }
}

/**
 * API: Update Configuration (Teacher only).
 */
function updateConfig(newConfig) {
    const email = getUserEmail();
    if (!Model.isTeacher(email)) throw new Error("Unauthorized");
    Model.saveConfig(newConfig);
    return { success: true };
}

/**
 * API: Save Questions (Teacher only).
 */
function saveQuestions(questions) {
    const email = getUserEmail();
    if (!Model.isTeacher(email)) throw new Error("Unauthorized");
    Model.saveQuestions(questions);
    return { success: true };
}

/**
 * API: Save Groups (Teacher only).
 */
function saveGroups(groups) {
    const email = getUserEmail();
    if (!Model.isTeacher(email)) throw new Error("Unauthorized");
    Model.saveGroups(groups);
    return { success: true };
}

/**
 * API: Save Students (Teacher only).
 */
function saveStudents(students) {
    const email = getUserEmail();
    if (!Model.isTeacher(email)) throw new Error("Unauthorized");
    Model.saveStudents(students);
    return { success: true };
}

/**
 * API: Get Report Data for a specific group (Teacher only).
 */
function getGroupReportData(groupCode) {
    const email = getUserEmail();
    if (!Model.isTeacher(email)) throw new Error("Unauthorized");

    return {
        questions: Model.getQuestions(),
        feedback: Model.getResponsesForGroup(groupCode)
    };
}

/**
 * API: Get data for Student Dashboard.
 */
function getStudentDashboardData() {
    try {
        const email = getUserEmail();
        const student = Model.getStudentByEmail(email);
        if (!student) throw new Error("Student not found: " + email);

        const config = Model.getConfig();
        const questions = Model.getQuestions();
        const allGroups = Model.getGroups();

        // Filter out own group if self-eval is disabled
        const targetGroupObjects = allGroups.filter(g => {
            if (config.allowSelfEval) return true;
            return g.code !== student.group;
        });

        const targetGroupCodes = targetGroupObjects.map(g => g.code);

        // Get previous responses by this student
        const myResponses = Model.getResponsesByReviewer(email);

        return {
            student: student,
            targetGroups: targetGroupCodes,
            groups: allGroups,
            questions: questions,
            myResponses: myResponses,
            config: config
        };
    } catch (e) {
        Logger.log("Error in getStudentDashboardData: " + e.toString());
        throw e;
    }
}

/**
 * API: Submit a review.
 */
function submitReview(targetGroup, answers) {
    const email = getUserEmail();
    const isTeacher = Model.isTeacher(email);
    const student = Model.getStudentByEmail(email);

    if (!student && !isTeacher) throw new Error("Unauthorized");

    // If student, apply restrictions
    if (!isTeacher) {
        const config = Model.getConfig();
        if (!config.surveyActive) throw new Error("Survey is closed");

        // Validate self-eval
        if (!config.allowSelfEval && student.group === targetGroup) {
            throw new Error("Self-evaluation is not allowed");
        }
    }

    Model.saveResponse(email, targetGroup, answers);
    return { success: true };
}

/**
 * API: Get Feedback for my group (Student).
 */
function getMyGroupFeedback() {
    const email = getUserEmail();
    const student = Model.getStudentByEmail(email);
    if (!student) throw new Error("Unauthorized");

    const config = Model.getConfig();
    if (!config.showFeedback) throw new Error("Feedback is not yet visible");

    const feedback = Model.getResponsesForGroup(student.group);
    return {
        group: student.group,
        feedback: feedback,
        questions: Model.getQuestions()
    };
}

/**
 * Setup function to initialize the Sheet (Run once manually).
 */
function setupDatabase() {
    Model.setupDatabase();
}
